import type { BrowserWindow } from "electron";
import type MsalAuthService from "@main/auth/msal-auth-service";
import type { CalendarEvent, EventReferenceArgs, RespondToEventArgs } from "@shared/schemas";
import type AppDatabase from "@main/db/database";
import buildEventReferenceKey from "@shared/event-reference";
import { IPC_CHANNELS } from "@shared/ipc";
import type GraphCalendarService from "@main/graph/calendar-service";
import type NewEventNotificationService from "@main/notifications/new-event-notification-service";
import type ReminderService from "@main/reminders/reminder-service";
import type { SyncService } from "@main/sync/sync-service";
import { showAndFocusMainWindow } from "@main/window";

interface EventActionServiceDependencies {
  auth: MsalAuthService;
  db: AppDatabase;
  getMainWindow: () => BrowserWindow | null;
  graph: GraphCalendarService;
  newEventNotifications: NewEventNotificationService;
  reminders: ReminderService;
  sync: SyncService;
}

class EventActionService {
  private readonly dependencies: EventActionServiceDependencies;
  private readonly pendingSeries = new Set<string>();

  constructor(dependencies: EventActionServiceDependencies) {
    this.dependencies = dependencies;
  }

  async respondToEvent(args: RespondToEventArgs): Promise<void> {
    if (!args.targetEventId || args.targetEventId === args.eventId) {
      return this.sendResponse(args, false);
    }

    const key = buildEventReferenceKey({
      calendarId: args.calendarId,
      eventId: args.targetEventId,
    });
    if (this.pendingSeries.has(key)) {
      throw new Error("A response to this series is already in progress.");
    }
    this.pendingSeries.add(key);
    try {
      await this.sendResponse(args, true);
    } finally {
      this.pendingSeries.delete(key);
    }
  }

  private async sendResponse(args: RespondToEventArgs, isSeriesTarget: boolean): Promise<void> {
    const homeAccountId = this.resolveCalendarHomeAccountId(args.calendarId);
    const assertSession = this.dependencies.auth.createAccountSessionGuard(homeAccountId);
    const current = this.dependencies.db.getEvent(args.calendarId, args.eventId);
    const notification = this.dependencies.newEventNotifications
      .getItems()
      .find((item) => item.calendarId === args.calendarId && item.eventId === args.eventId);
    if (
      (args.notificationRevision !== undefined &&
        notification?.revision !== args.notificationRevision) ||
      (isSeriesTarget &&
        (!current ||
          current.cancelled ||
          current.isOrganizer ||
          current.seriesMasterId !== args.targetEventId))
    ) {
      throw new Error("The invitation changed. Review the latest update before responding.");
    }
    const reference = {
      calendarId: args.calendarId,
      eventId: args.eventId,
      revision: notification?.revision,
    };
    await this.dependencies.graph.respondToEvent(args, homeAccountId);
    assertSession();
    const completed = this.dependencies.newEventNotifications.dismissIfCurrent(reference, () => {
      if (current && !isSeriesTarget) {
        this.dependencies.db.upsertEvent(applyResponseToEvent(current, args.action));
      }
    });

    if (isSeriesTarget) {
      await this.dependencies.reminders.checkNow();
      assertSession();
      await this.dependencies.sync.syncAll("mutation", homeAccountId);
      return;
    }

    let nextEvent: CalendarEvent | null = null;
    try {
      const refreshed = await this.dependencies.graph.getEvent(
        args.calendarId,
        args.eventId,
        homeAccountId,
      );
      nextEvent = mergeCachedAttachments(refreshed, current);
    } catch {}

    assertSession();

    if (nextEvent && completed) {
      const refreshed = nextEvent;
      this.dependencies.newEventNotifications.dismissIfCurrent(
        { ...reference, revision: undefined },
        () => {
          replaceStoredEvent(
            this.dependencies.db,
            current,
            applyResponseToEvent(refreshed, args.action),
          );
        },
      );
    }

    await this.dependencies.reminders.checkNow();
    assertSession();
    void this.dependencies.sync.syncAll("mutation", homeAccountId);
  }

  openInApp(args: EventReferenceArgs): boolean {
    const calendarEvent = this.dependencies.db.getEvent(args.calendarId, args.eventId);
    if (!calendarEvent) {
      return false;
    }

    const window = this.dependencies.getMainWindow();
    if (!window || window.isDestroyed()) {
      return false;
    }

    showAndFocusMainWindow(window);
    window.webContents.send(IPC_CHANNELS.eventsOpenInAppRequested, calendarEvent);
    return true;
  }

  private resolveCalendarHomeAccountId(calendarId: string): string {
    const homeAccountId = this.dependencies.db.getCalendarHomeAccountId(calendarId);
    if (!homeAccountId) {
      throw new Error("Calendar not found.");
    }

    return homeAccountId;
  }
}

function mergeCachedAttachments(
  event: CalendarEvent,
  current: CalendarEvent | null,
): CalendarEvent {
  if (!current || current.attachments.length === 0 || event.attachments.length > 0) {
    return event;
  }

  return {
    ...event,
    attachments: current.attachments,
    hasAttachments: event.hasAttachments || current.attachments.length > 0,
  };
}

function applyResponseToEvent(
  event: CalendarEvent,
  action: RespondToEventArgs["action"],
): CalendarEvent {
  return {
    ...event,
    isReminderOn: action === "decline" ? false : event.isReminderOn,
    responseStatus: {
      response: action === "accept" ? "accepted" : action === "decline" ? "declined" : "tentative",
      time: new Date().toISOString(),
    },
  };
}

function replaceStoredEvent(
  db: AppDatabase,
  current: CalendarEvent | null,
  nextEvent: CalendarEvent,
): void {
  db.upsertEvent(nextEvent);

  if (current && current.id !== nextEvent.id) {
    db.deleteEvent(current.calendarId, current.id);
  }
}

export default EventActionService;
