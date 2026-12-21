import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faClock, faPaperPlane, faUser } from "@fortawesome/free-regular-svg-icons";
import type {
  AccountSummary,
  AttachmentDeleteArgs,
  AttachmentReferenceArgs,
  AttachmentUploadArgs,
  BodyContentType,
  CalendarEvent,
  CalendarSummary,
  ContactSuggestion,
  EventAttachment,
  EventDraft,
  EventParticipant,
  EventResponseAction,
  ForwardEventArgs,
  OutlookCategory,
  Recurrence,
  SearchContactsArgs,
  UserSettings,
} from "@shared/schemas";
import {
  fromDateTimeInputValue,
  getOutlookCategoryColor,
  toDateTimeInputValue,
} from "@shared/calendar";
import type { SyncWindowDays } from "@shared/sync";
import type {
  LocationCoordinates,
  LocationSuggestion,
  SearchLocationsArgs,
} from "@shared/locations";
import {
  attendeeAvailabilityArgsSchema,
  attendeeEmailSchema,
  MAX_AVAILABILITY_RANGE_MS,
  type AttendeeAvailability,
  type AttendeeAvailabilityArgs,
} from "@shared/attendee-availability";

import type { EditorState } from "../event-editor-state";
import type { CalendarOverlapTarget } from "../event-overlap";
import { formatHeaderDate, formatLocalizedDate } from "../date-formatting";
import { toCalendarOverlapTarget } from "../event-overlap";
import { MeetingIcon, TeamsIcon } from "./meeting-icon";
import DatePicker from "./date-picker";
import AcceptScopeButtons from "./accept-scope-buttons";
import OverlapWarning from "./overlap-warning";
import SafeHtmlBody from "./safe-html-body";
import ContactAvatar from "./contact-avatar";
import SettingsSelect from "./settings-select";
import useAttendeeAvailability from "../hooks/use-attendee-availability";
import MeetingPlanner from "./meeting-planner";
import LocationInput from "./location-input";
import LocationMapPreview from "./location-map-preview";
import LocationModeToggle from "./location-mode-toggle";
import SchedulingAssistant from "./scheduling-assistant";
import { getSchedulingWindow, type SchedulingView } from "../scheduling-assistant";
import {
  getPlannerDay,
  getAvailabilityInRange,
  snapPlannerRange,
  movePlannerRange,
  toPlannerInput,
} from "../meeting-planner";

interface EventEditorDialogProps {
  accounts: AccountSummary[];
  availableCategoriesByAccount: Record<string, OutlookCategory[]>;
  busy: boolean;
  calendars: CalendarSummary[];
  categoriesLoading: boolean;
  errorMessage: null | string;
  onAddAttachment: (args: AttachmentUploadArgs) => Promise<EventAttachment[]>;
  onCancelMeeting: (event: CalendarEvent, comment: string) => Promise<void>;
  onDelete: (event: CalendarEvent, targetEventId?: string) => Promise<void>;
  onDismiss: () => void;
  onDownloadAttachment: (args: AttachmentReferenceArgs) => Promise<boolean>;
  onDuplicate: (draft: EventDraft) => void;
  onForward: (args: ForwardEventArgs) => Promise<void>;
  onFindAcceptConflicts: (target: CalendarOverlapTarget) => Promise<CalendarEvent[]>;
  onListAttachments: (event: CalendarEvent) => Promise<EventAttachment[]>;
  onOpenAttachment: (args: AttachmentReferenceArgs) => Promise<void>;
  onOpenInOutlook: (url: string) => Promise<void>;
  onRemoveAttachment: (args: AttachmentDeleteArgs) => Promise<EventAttachment[]>;
  onRespond: (
    event: CalendarEvent,
    action: EventResponseAction,
    comment: string,
    sendResponse: boolean,
    targetEventId?: string,
  ) => Promise<void>;
  onSearchContacts: (args: SearchContactsArgs) => Promise<ContactSuggestion[]>;
  onSearchLocations: (args: SearchLocationsArgs) => Promise<LocationSuggestion[]>;
  onGetAttendeeAvailability: (args: AttendeeAvailabilityArgs) => Promise<AttendeeAvailability[]>;
  onSave: (draft: EventDraft) => Promise<void>;
  state: EditorState | null;
  syncWindow?: null | SyncWindowDays;
  timeFormat: UserSettings["timeFormat"];
}

interface EditorFormState {
  allDay: boolean;
  allowNewTimeProposals: boolean;
  attendees: EventParticipant[];
  body: string;
  bodyContentType: BodyContentType;
  calendarId: string;
  categories: string[];
  endInput: string;
  isOnlineMeeting: boolean;
  isReminderOn: boolean;
  location: string;
  isPhysicalLocation: boolean;
  locationCoordinates: LocationCoordinates | null;
  optionalAttendeesInput: string;
  recurrenceDayOfMonth: string;
  recurrenceDaysOfWeek: string[];
  recurrenceEnabled: boolean;
  recurrenceEndDate: string;
  recurrenceInterval: string;
  recurrenceOccurrences: string;
  recurrenceRangeType: Recurrence["range"]["type"];
  recurrenceType: Recurrence["pattern"]["type"];
  reminderMinutesBeforeStart: string;
  requiredAttendeesInput: string;
  responseComment: string;
  responseRequested: boolean;
  sensitivity: NonNullable<CalendarEvent["sensitivity"]>;
  showAs: NonNullable<CalendarEvent["showAs"]>;
  startInput: string;
  subject: string;
}

interface CategoryOption {
  color: string;
  displayName: string;
}

interface PendingEventResponse {
  action: EventResponseAction;
  comment: string;
  event: CalendarEvent;
  sendResponse: boolean;
  targetEventId?: string;
}

/**
 * Fields the Save action consumes (directly or via buildDraft). Adding a
 * new EditorFormState field? Either list it here, or add it to
 * ExcludedDirtyField below — the type-level check will fail to compile
 * otherwise.
 */
const SAVABLE_FORM_FIELDS = [
  "allDay",
  "allowNewTimeProposals",
  "attendees",
  "body",
  "bodyContentType",
  "calendarId",
  "categories",
  "endInput",
  "isOnlineMeeting",
  "isReminderOn",
  "location",
  "isPhysicalLocation",
  "locationCoordinates",
  "optionalAttendeesInput",
  "recurrenceDayOfMonth",
  "recurrenceDaysOfWeek",
  "recurrenceEnabled",
  "recurrenceEndDate",
  "recurrenceInterval",
  "recurrenceOccurrences",
  "recurrenceRangeType",
  "recurrenceType",
  "reminderMinutesBeforeStart",
  "requiredAttendeesInput",
  "responseRequested",
  "sensitivity",
  "showAs",
  "startInput",
  "subject",
] as const satisfies readonly (keyof EditorFormState)[];

/** Form fields intentionally excluded from the dirty check (UI-only state). */
type ExcludedDirtyField = "responseComment";

/**
 * Compile-time guarantee that every EditorFormState field is either
 * savable or explicitly excluded. If this errors, audit the new field
 * and add it to one list or the other.
 */
type _UncoveredFormFields = Exclude<
  keyof EditorFormState,
  ExcludedDirtyField | (typeof SAVABLE_FORM_FIELDS)[number]
>;
const _formFieldCoverageCheck: [_UncoveredFormFields] extends [never]
  ? true
  : _UncoveredFormFields = true;
void _formFieldCoverageCheck;

const MAX_ATTACHMENT_SIZE_BYTES = 3 * 1024 * 1024;

function getSavableFormFingerprint(form: EditorFormState): string {
  return JSON.stringify(SAVABLE_FORM_FIELDS.map((key) => form[key]));
}

function buildAccountParticipant(account: AccountSummary | null): EventParticipant | null {
  if (!account) {
    return null;
  }

  return {
    email: account.username,
    name: account.name,
    response: null,
    status: null,
    type: "required",
  };
}

function EventEditorDialog(props: EventEditorDialogProps) {
  const { t } = useTranslation();
  const [attachments, setAttachments] = useState<EventAttachment[]>([]);
  const [attachmentError, setAttachmentError] = useState<null | string>(null);
  const [attachmentsBusy, setAttachmentsBusy] = useState(false);
  const [form, setForm] = useState<EditorFormState | null>(null);
  const [initialForm, setInitialForm] = useState<EditorFormState | null>(null);
  const [locationComposing, setLocationComposing] = useState(false);
  const [sidebarTab, setSidebarTab] = useState<"attendees" | "scheduling">("attendees");
  const [assistantDate, setAssistantDate] = useState<string | null>(null);
  const [assistantView, setAssistantView] = useState<SchedulingView>("day");
  const [assistantInputs, setAssistantInputs] = useState({
    required: "",
    optional: "",
    resource: "",
  });
  const assistantTriggerRef = useRef<HTMLButtonElement>(null);
  const subjectRef = useRef<HTMLInputElement>(null);
  const discardDialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const showEditor = React.useCallback((dialog: HTMLDialogElement | null) => {
    if (!dialog) {
      return;
    }
    dialog.showModal();
    subjectRef.current?.focus();
    return () => dialog.close();
  }, []);
  const sidebarId = useId();
  const availabilityCalendar = props.calendars.find((calendar) => calendar.id === form?.calendarId);
  const availabilityAccount = props.accounts.find(
    (account) => account.homeAccountId === availabilityCalendar?.homeAccountId,
  );
  const plannerOrganizer = availabilityCalendar?.ownerAddress || availabilityAccount?.username;
  const plannerParticipants = useMemo<EventParticipant[]>(
    () => [
      ...(plannerOrganizer
        ? [
            {
              email: plannerOrganizer,
              name: availabilityCalendar?.ownerName || availabilityAccount?.name || null,
              type: "required" as const,
              response: null,
              status: null,
            },
          ]
        : []),
      ...(form?.attendees ?? []).filter(
        (person, index, people) =>
          !person.email ||
          (normalizeAttendeeEmail(person.email) !== normalizeAttendeeEmail(plannerOrganizer) &&
            people.findIndex(
              (candidate) =>
                normalizeAttendeeEmail(candidate.email) === normalizeAttendeeEmail(person.email),
            ) === index),
      ),
    ],
    [form?.attendees, plannerOrganizer, availabilityCalendar?.ownerName, availabilityAccount?.name],
  );
  const availabilityArgs =
    props.state?.mode === "create" && form
      ? buildAvailabilityArgs(form, plannerOrganizer, assistantDate, assistantView)
      : null;
  const dayAvailability = useAttendeeAvailability(
    availabilityArgs,
    props.onGetAttendeeAvailability,
    60_000,
  );
  let selectedRange: { start: number; end: number } | null = null;
  try {
    const range = form ? buildEventTimeRange(form) : null;
    if (range) {
      selectedRange = { start: Date.parse(range.start), end: Date.parse(range.end) };
    }
  } catch {
    selectedRange = null;
  }
  const availability = {
    ...dayAvailability,
    items: dayAvailability.items.map((item) => ({
      ...item,
      status: selectedRange
        ? getAvailabilityInRange(item, selectedRange.start, selectedRange.end)
        : ("unknown" as const),
    })),
  };

  useEffect(() => {
    const next = buildFormState(props.state);
    setForm(next);
    setInitialForm(next);
    setLocationComposing(false);
    setSidebarTab("attendees");
    setAssistantDate(null);
    setAssistantView("day");
    setAssistantInputs({ required: "", optional: "", resource: "" });
  }, [props.state]);

  const attachmentSourceEvent = props.state?.mode === "edit" ? props.state.event : null;

  useEffect(() => {
    setAttachmentError(null);
  }, [attachmentSourceEvent?.calendarId, attachmentSourceEvent?.id]);

  useEffect(() => {
    const event = attachmentSourceEvent;
    if (!event) {
      setAttachments([]);
      setAttachmentsBusy(false);
      return;
    }

    if (!event.hasAttachments && event.attachments.length === 0) {
      setAttachments([]);
      setAttachmentsBusy(false);
      return;
    }

    let cancelled = false;
    setAttachments(event.attachments);
    setAttachmentsBusy(true);
    void props
      .onListAttachments(event)
      .then((items) => {
        if (!cancelled) {
          setAttachments(items);
          setAttachmentsBusy(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setAttachments(event.attachments);
          setAttachmentsBusy(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [attachmentSourceEvent, props.onListAttachments]);

  const isDirty = useMemo(() => {
    if (form === null || initialForm === null) {
      return false;
    }
    return getSavableFormFingerprint(form) !== getSavableFormFingerprint(initialForm);
  }, [form, initialForm]);

  if (!props.state || !form) {
    return null;
  }

  const editedEvent = props.state.mode === "edit" ? props.state.event : null;
  const isEdit = Boolean(editedEvent);
  const readOnlyForAttendee = Boolean(editedEvent && !editedEvent.isOrganizer);
  const selectedCalendar =
    props.calendars.find((calendar) => calendar.id === form.calendarId) ?? null;
  const availableCategories = selectedCalendar
    ? (props.availableCategoriesByAccount[selectedCalendar.homeAccountId] ?? [])
    : [];
  const organizer = selectedCalendar
    ? buildAccountParticipant(
        props.accounts.find(
          (account) => account.homeAccountId === selectedCalendar.homeAccountId,
        ) ?? null,
      )
    : null;
  const changePlanningDate = (date: string) => {
    const offset = daysBetweenDateInputs(form.startInput.slice(0, 10), date);
    const range = {
      startInput: `${date}${form.startInput.slice(10, 16)}`,
      endInput: `${addDaysToDateInput(form.endInput.slice(0, 10), offset)}${form.endInput.slice(10, 16)}`,
    };
    updateForm(
      setForm,
      form.allDay
        ? range
        : movePlannerRange(
            form.startInput,
            form.endInput,
            Date.parse(snapPlannerRange(range.startInput, range.endInput).startInput),
          ),
    );
    if (assistantDate) {
      setAssistantDate(date);
    }
  };
  const removeAttendeeLabel = t("eventEditor.removeAttendee");
  const assistantInputLabels = {
    required: t("eventEditor.assistant.add.required"),
    optional: t("eventEditor.assistant.add.optional"),
    resource: t("eventEditor.assistant.add.resource"),
  };
  const finishPlanning = () => {
    setForm((current) =>
      current
        ? { ...current, attendees: mergePlanningAttendees(current.attendees, assistantInputs) }
        : current,
    );
    setAssistantInputs({ required: "", optional: "", resource: "" });
    setAssistantDate(null);
    globalThis.requestAnimationFrame?.(() => assistantTriggerRef.current?.focus());
  };

  const canModifyAttachments = Boolean(
    editedEvent && !readOnlyForAttendee && !editedEvent.cancelled,
  );

  async function addAttachmentFiles(files: FileList | null): Promise<void> {
    if (!editedEvent || !files || files.length === 0) {
      return;
    }

    const selectedFiles = [...files];
    const oversizedFile = selectedFiles.find((file) => file.size >= MAX_ATTACHMENT_SIZE_BYTES);
    if (oversizedFile) {
      setAttachmentError(
        t("eventEditor.attachmentTooLarge", {
          limit: formatAttachmentSize(MAX_ATTACHMENT_SIZE_BYTES),
          name: oversizedFile.name,
        }),
      );
      return;
    }

    setAttachmentsBusy(true);
    setAttachmentError(null);
    try {
      for (const file of selectedFiles) {
        const attachment = await readFileAsAttachment(file);
        const nextAttachments = await props.onAddAttachment({
          attachment,
          calendarId: editedEvent.calendarId,
          eventId: editedEvent.id,
        });
        setAttachments(nextAttachments);
      }
    } catch (error) {
      setAttachmentError(toAttachmentErrorMessage(error, t("app.unexpectedError")));
    } finally {
      setAttachmentsBusy(false);
    }
  }

  async function removeAttachment(attachment: EventAttachment): Promise<void> {
    if (!editedEvent) {
      return;
    }

    setAttachmentsBusy(true);
    setAttachmentError(null);
    try {
      const nextAttachments = await props.onRemoveAttachment({
        attachmentId: attachment.id,
        calendarId: editedEvent.calendarId,
        eventId: editedEvent.id,
      });
      setAttachments(nextAttachments);
    } catch (error) {
      setAttachmentError(toAttachmentErrorMessage(error, t("app.unexpectedError")));
    } finally {
      setAttachmentsBusy(false);
    }
  }

  async function openAttachment(attachment: EventAttachment): Promise<void> {
    if (!editedEvent || attachment.attachmentType === "reference") {
      setAttachmentError(t("eventEditor.attachmentUnsupported"));
      return;
    }

    setAttachmentsBusy(true);
    setAttachmentError(null);
    try {
      await props.onOpenAttachment({
        attachmentId: attachment.id,
        calendarId: editedEvent.calendarId,
        eventId: editedEvent.id,
      });
    } catch (error) {
      setAttachmentError(toAttachmentErrorMessage(error, t("app.unexpectedError")));
    } finally {
      setAttachmentsBusy(false);
    }
  }

  async function downloadAttachment(attachment: EventAttachment): Promise<void> {
    if (!editedEvent || attachment.attachmentType === "reference") {
      setAttachmentError(t("eventEditor.attachmentUnsupported"));
      return;
    }

    setAttachmentsBusy(true);
    setAttachmentError(null);
    try {
      await props.onDownloadAttachment({
        attachmentId: attachment.id,
        calendarId: editedEvent.calendarId,
        eventId: editedEvent.id,
      });
    } catch (error) {
      setAttachmentError(toAttachmentErrorMessage(error, t("app.unexpectedError")));
    } finally {
      setAttachmentsBusy(false);
    }
  }

  function requestDismiss(): void {
    if (!isEdit && isDirty) {
      discardDialogRef.current?.showModal();
      return;
    }
    props.onDismiss();
  }

  return (
    <dialog
      aria-labelledby={titleId}
      className="slide-panel-backdrop"
      closedby="none"
      ref={showEditor}
    >
      <button
        aria-hidden="true"
        className="slide-panel-backdrop__dismiss"
        onClick={requestDismiss}
        onMouseDown={(event) => event.preventDefault()}
        tabIndex={-1}
        type="button"
      />
      <section
        className={`slide-panel${isEdit ? "" : " slide-panel--planning"}${assistantDate ? " slide-panel--assistant" : ""}`}
      >
        <header className="slide-panel__header">
          <div className="slide-panel__header-title">
            <h3 id={titleId}>
              {assistantDate
                ? t("eventEditor.assistant.title")
                : isEdit
                  ? t("eventEditor.editEventTitle")
                  : t("eventEditor.newEventTitle")}
            </h3>
          </div>
          <div className="slide-panel__header-actions">
            {editedEvent?.onlineMeeting?.joinUrl && !editedEvent.cancelled && (
              <button
                className="ghost-button"
                onClick={() => {
                  void props.onOpenInOutlook(editedEvent.onlineMeeting!.joinUrl!);
                }}
                type="button"
              >
                <MeetingIcon url={editedEvent.onlineMeeting!.joinUrl!} />
                <span>{t("eventEditor.joinMeeting")}</span>
              </button>
            )}
            <button
              className="icon-button"
              onClick={requestDismiss}
              type="button"
              aria-label={t("common.close")}
            >
              <CloseIcon />
            </button>
          </div>
        </header>
        {!assistantDate && (
          <EventToolbar
            availableCategories={availableCategories}
            busy={props.busy}
            categoriesLoading={props.categoriesLoading}
            editedEvent={editedEvent}
            form={form}
            homeAccountId={selectedCalendar?.homeAccountId ?? null}
            onChange={setForm}
            onDelete={
              editedEvent &&
              (editedEvent.cancelled ||
                (editedEvent.isOrganizer && editedEvent.attendees.length === 0))
                ? () => {
                    void props.onDelete(editedEvent);
                  }
                : undefined
            }
            onDuplicate={() => {
              void props.onDuplicate(buildDraft(form, editedEvent));
            }}
            onForward={props.onForward}
            onSearchContacts={props.onSearchContacts}
          />
        )}

        {assistantDate ? (
          <SchedulingAssistant
            date={assistantDate}
            view={assistantView}
            onViewChange={setAssistantView}
            startInput={form.startInput}
            endInput={form.endInput}
            allDay={form.allDay}
            participants={plannerParticipants}
            organizerEmail={plannerOrganizer}
            availability={dayAvailability.items}
            loading={dayAvailability.loading}
            disabled={props.busy || !selectedCalendar?.canEdit}
            homeAccountId={selectedCalendar?.homeAccountId}
            timeFormat={props.timeFormat}
            controls={
              <AssistantTimeControls
                disabled={props.busy || !selectedCalendar?.canEdit}
                form={form}
                onChange={setForm}
                onDateChange={changePlanningDate}
                timeFormat={props.timeFormat}
              />
            }
            renderParticipantInput={(type) => (
              <AttendeePillsInput
                leadingIcon={
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                  >
                    <path d="M12 5v14M5 12h14" />
                  </svg>
                }
                attendees={[]}
                disabled={props.busy || !selectedCalendar?.canEdit}
                homeAccountId={selectedCalendar?.homeAccountId ?? null}
                inputValue={assistantInputs[type]}
                label={assistantInputLabels[type]}
                onInputChange={(value) =>
                  setAssistantInputs((current) => ({ ...current, [type]: value }))
                }
                onCommit={(value) => {
                  setForm((current) =>
                    current
                      ? {
                          ...current,
                          attendees: mergePlanningAttendees(current.attendees, {
                            required: "",
                            optional: "",
                            resource: "",
                            [type]: value,
                          }),
                        }
                      : current,
                  );
                  setAssistantInputs((current) => ({ ...current, [type]: "" }));
                }}
                onSearchContacts={props.onSearchContacts}
                onRemove={() => {}}
                selectedAttendees={plannerParticipants}
                removeLabel={removeAttendeeLabel}
              />
            )}
            onDateChange={setAssistantDate}
            onChange={(range) => updateForm(setForm, range)}
            onRemove={(index) =>
              setForm((current) =>
                current
                  ? {
                      ...current,
                      attendees: current.attendees.filter((person) =>
                        plannerParticipants[index]?.email
                          ? normalizeAttendeeEmail(person.email) !==
                            normalizeAttendeeEmail(plannerParticipants[index]?.email)
                          : person !== plannerParticipants[index],
                      ),
                    }
                  : current,
              )
            }
            onBack={finishPlanning}
          />
        ) : (
          <>
            <div className="slide-panel__details">
              <div className="slide-panel__body">
                {props.errorMessage && (
                  <div className="banner banner--error">{props.errorMessage}</div>
                )}

                <div className="slide-panel__section">
                  <div className="field-row">
                    <CalendarSelectIcon />
                    <SettingsSelect
                      aria-label={t("eventEditor.calendar")}
                      className="calendar-select"
                      disabled={readOnlyForAttendee}
                      onChange={(calendarId) => updateForm(setForm, { calendarId })}
                      options={props.calendars.map((calendar) => ({
                        value: calendar.id,
                        label: `${calendar.name}${calendar.ownerAddress ? ` (${calendar.ownerAddress})` : ""}`,
                      }))}
                      value={form.calendarId}
                    />
                  </div>

                  <div className="field-row">
                    <SubjectIcon />
                    <input
                      className="field-input field-input--underline"
                      onChange={(event) => updateForm(setForm, { subject: event.target.value })}
                      placeholder={t("eventEditor.subject")}
                      readOnly={readOnlyForAttendee}
                      ref={subjectRef}
                      spellCheck
                      type="text"
                      value={form.subject}
                    />
                  </div>

                  <div className="field-row field-row--attendees">
                    <AttendeesIcon />
                    <AttendeePillsInput
                      availability={props.state?.mode === "create" ? availability : undefined}
                      attendees={getAttendeesByType(form.attendees, "required")}
                      disabled={readOnlyForAttendee || !selectedCalendar?.canEdit}
                      homeAccountId={selectedCalendar?.homeAccountId ?? null}
                      inputValue={form.requiredAttendeesInput}
                      label={t("eventEditor.requiredAttendees")}
                      onCommit={(value) => commitAttendeeInput(setForm, value, "required")}
                      onInputChange={(requiredAttendeesInput) =>
                        updateForm(setForm, { requiredAttendeesInput })
                      }
                      onSearchContacts={props.onSearchContacts}
                      onRemove={(index) =>
                        setForm((current) =>
                          current
                            ? {
                                ...current,
                                attendees: replaceAttendeesByType(
                                  current.attendees,
                                  "required",
                                  getAttendeesByType(current.attendees, "required").filter(
                                    (_, attendeeIndex) => attendeeIndex !== index,
                                  ),
                                ),
                              }
                            : current,
                        )
                      }
                      selectedAttendees={form.attendees}
                      removeLabel={removeAttendeeLabel}
                    />
                  </div>

                  <div className="field-row field-row--attendees">
                    <AttendeesIcon />
                    <AttendeePillsInput
                      availability={props.state?.mode === "create" ? availability : undefined}
                      attendees={getAttendeesByType(form.attendees, "optional")}
                      disabled={readOnlyForAttendee || !selectedCalendar?.canEdit}
                      homeAccountId={selectedCalendar?.homeAccountId ?? null}
                      inputValue={form.optionalAttendeesInput}
                      label={t("eventEditor.optionalAttendees")}
                      onCommit={(value) => commitAttendeeInput(setForm, value, "optional")}
                      onInputChange={(optionalAttendeesInput) =>
                        updateForm(setForm, { optionalAttendeesInput })
                      }
                      onSearchContacts={props.onSearchContacts}
                      onRemove={(index) =>
                        setForm((current) =>
                          current
                            ? {
                                ...current,
                                attendees: replaceAttendeesByType(
                                  current.attendees,
                                  "optional",
                                  getAttendeesByType(current.attendees, "optional").filter(
                                    (_, attendeeIndex) => attendeeIndex !== index,
                                  ),
                                ),
                              }
                            : current,
                        )
                      }
                      selectedAttendees={form.attendees}
                      removeLabel={removeAttendeeLabel}
                    />
                  </div>

                  <div className="field-row field-row--location">
                    <LocationModeToggle
                      physical={form.isPhysicalLocation}
                      disabled={readOnlyForAttendee}
                      onChange={(isPhysicalLocation) =>
                        updateForm(setForm, { isPhysicalLocation, locationCoordinates: null })
                      }
                    />
                    <div className="location-field-group">
                      <LocationInput
                        disabled={readOnlyForAttendee}
                        physical={form.isPhysicalLocation}
                        onCompositionChange={setLocationComposing}
                        onChange={(location) =>
                          updateForm(setForm, { location, locationCoordinates: null })
                        }
                        onSelect={(item) =>
                          updateForm(setForm, { locationCoordinates: item.coordinates ?? null })
                        }
                        onSearch={props.onSearchLocations}
                        resetToken={props.state}
                        value={form.location}
                      />
                    </div>
                    {form.isPhysicalLocation && (
                      <LocationMapPreview
                        location={form.location}
                        composing={locationComposing}
                        coordinates={form.locationCoordinates}
                        onSearch={props.onSearchLocations}
                      />
                    )}
                  </div>
                </div>

                <div className="slide-panel__section">
                  <div className="scheduling-teams-stack">
                    <SchedulingSection
                      disabled={readOnlyForAttendee}
                      form={form}
                      onChange={setForm}
                      timeFormat={props.timeFormat}
                      action={
                        !isEdit ? (
                          <button
                            ref={assistantTriggerRef}
                            type="button"
                            className="scheduling-assistant-trigger"
                            disabled={props.busy || !selectedCalendar?.canEdit}
                            onClick={() => {
                              setForm((current) =>
                                current
                                  ? {
                                      ...current,
                                      attendees: mergeAttendeesWithInput(
                                        mergeAttendeesWithInput(
                                          current.attendees,
                                          current.requiredAttendeesInput,
                                          "required",
                                        ),
                                        current.optionalAttendeesInput,
                                        "optional",
                                      ),
                                      requiredAttendeesInput: "",
                                      optionalAttendeesInput: "",
                                    }
                                  : current,
                              );
                              setAssistantDate(form.startInput.slice(0, 10));
                            }}
                          >
                            <CalendarSelectIcon />
                            <span>{t("eventEditor.assistant.title")}</span>
                          </button>
                        ) : undefined
                      }
                    />
                    {!editedEvent?.onlineMeeting?.joinUrl && (
                      <TeamsSection
                        disabled={readOnlyForAttendee}
                        event={editedEvent}
                        form={form}
                        onChange={setForm}
                      />
                    )}
                  </div>
                </div>

                <div className="slide-panel__section">
                  <AttachmentsSection
                    attachments={attachments}
                    busy={attachmentsBusy}
                    canModify={canModifyAttachments}
                    errorMessage={attachmentError}
                    event={editedEvent}
                    onAddFiles={(files) => {
                      void addAttachmentFiles(files);
                    }}
                    onDownload={(attachment) => {
                      void downloadAttachment(attachment);
                    }}
                    onOpen={(attachment) => {
                      void openAttachment(attachment);
                    }}
                    onRemove={(attachment) => {
                      void removeAttachment(attachment);
                    }}
                  />
                </div>
                <div className="slide-panel__section">
                  <h4 className="slide-panel__section-title">{t("eventEditor.notes")}</h4>
                  <NotesSection disabled={readOnlyForAttendee} form={form} onChange={setForm} />
                </div>

                {editedEvent?.isOrganizer && !editedEvent.cancelled && (
                  <div className="slide-panel__section">
                    <h4 className="slide-panel__section-title">
                      {t("eventEditor.optionalResponses")}
                    </h4>
                    <CollapsibleSection title={t("eventEditor.optionalResponseActions")}>
                      <ResponsesSection
                        busy={props.busy}
                        event={editedEvent}
                        form={form}
                        onCancelMeeting={props.onCancelMeeting}
                        onResponseCommentChange={(responseComment) =>
                          setForm((current) =>
                            current ? { ...current, responseComment } : current,
                          )
                        }
                      />
                    </CollapsibleSection>
                  </div>
                )}
              </div>

              <footer className="slide-panel__footer">
                <div className="slide-panel__footer-left" />
                <div className="slide-panel__footer-right">
                  <button className="ghost-button" onClick={requestDismiss} type="button">
                    {t("common.cancel")}
                  </button>
                  {!readOnlyForAttendee && (
                    <button
                      className="primary-button"
                      disabled={
                        props.busy || form.subject.trim().length === 0 || (isEdit && !isDirty)
                      }
                      onClick={() => {
                        void props.onSave(buildDraft(form, editedEvent));
                      }}
                      type="button"
                    >
                      {props.busy
                        ? t("common.saving")
                        : isEdit
                          ? t("eventEditor.saveChanges")
                          : t("eventEditor.createEvent")}
                    </button>
                  )}
                </div>
              </footer>
            </div>

            <aside className="slide-panel__sidebar">
              {!isEdit && (
                <div
                  className="event-sidebar__tabs"
                  role="tablist"
                  aria-label={t("eventEditor.newEventTitle")}
                >
                  {(["attendees", "scheduling"] as const).map((tab) => (
                    <button
                      key={tab}
                      id={`${sidebarId}-${tab}-tab`}
                      className="event-sidebar__tab"
                      type="button"
                      role="tab"
                      aria-selected={sidebarTab === tab}
                      aria-controls={`${sidebarId}-panel`}
                      tabIndex={sidebarTab === tab ? 0 : -1}
                      onClick={() => setSidebarTab(tab)}
                      onKeyDown={(event) => {
                        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
                          return;
                        }
                        event.preventDefault();
                        const next =
                          event.key === "Home"
                            ? "attendees"
                            : event.key === "End"
                              ? "scheduling"
                              : tab === "attendees"
                                ? "scheduling"
                                : "attendees";
                        setSidebarTab(next);
                        document.getElementById(`${sidebarId}-${next}-tab`)?.focus();
                      }}
                    >
                      <FontAwesomeIcon
                        icon={tab === "attendees" ? faUser : faClock}
                        aria-hidden="true"
                      />
                      <span>{t(`eventEditor.tabs.${tab}`)}</span>
                    </button>
                  ))}
                </div>
              )}
              <div
                id={!isEdit ? `${sidebarId}-panel` : undefined}
                role={!isEdit ? "tabpanel" : undefined}
                aria-labelledby={!isEdit ? `${sidebarId}-${sidebarTab}-tab` : undefined}
                className={
                  !isEdit ? `event-sidebar__panel event-sidebar__panel--${sidebarTab}` : undefined
                }
              >
                {!isEdit && sidebarTab === "scheduling" ? (
                  <MeetingPlanner
                    startInput={form.startInput}
                    endInput={form.endInput}
                    allDay={form.allDay}
                    participants={plannerParticipants}
                    availability={dayAvailability.items}
                    loading={dayAvailability.loading}
                    disabled={props.busy || !selectedCalendar?.canEdit}
                    homeAccountId={selectedCalendar?.homeAccountId}
                    timeFormat={props.timeFormat}
                    onChange={(range) => updateForm(setForm, range)}
                    onDateChange={changePlanningDate}
                  />
                ) : (
                  <AttendeesSidebar
                    busy={props.busy}
                    event={editedEvent}
                    attendees={form.attendees}
                    form={form}
                    homeAccountId={selectedCalendar?.homeAccountId}
                    onDelete={props.onDelete}
                    onFindAcceptConflicts={props.onFindAcceptConflicts}
                    organizer={organizer}
                    onRespond={props.onRespond}
                    onResponseCommentChange={(responseComment) =>
                      setForm((current) => (current ? { ...current, responseComment } : current))
                    }
                    syncWindow={props.syncWindow}
                    timeFormat={props.timeFormat}
                  />
                )}
              </div>
            </aside>
          </>
        )}
      </section>
      {!isEdit && (
        <dialog
          aria-labelledby={`${titleId}-discard`}
          className="dialog-card discard-draft"
          ref={discardDialogRef}
        >
          <h3 id={`${titleId}-discard`}>{t("eventEditor.discardDraftQuestion")}</h3>
          <div className="dialog-footer">
            <button
              className="primary-button"
              onClick={() => discardDialogRef.current?.close()}
              type="button"
            >
              {t("eventEditor.keepEditing")}
            </button>
            <button
              className="ghost-button ghost-button--danger"
              onClick={() => {
                discardDialogRef.current?.close();
                props.onDismiss();
              }}
              type="button"
            >
              {t("eventEditor.discardDraft")}
            </button>
          </div>
        </dialog>
      )}
    </dialog>
  );
}

function AttachmentsSection({
  attachments,
  busy,
  canModify,
  errorMessage,
  event,
  onAddFiles,
  onDownload,
  onOpen,
  onRemove,
}: {
  attachments: EventAttachment[];
  busy: boolean;
  canModify: boolean;
  errorMessage: null | string;
  event: CalendarEvent | null;
  onAddFiles: (files: FileList | null) => void;
  onDownload: (attachment: EventAttachment) => void;
  onOpen: (attachment: EventAttachment) => void;
  onRemove: (attachment: EventAttachment) => void;
}) {
  const { t } = useTranslation();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const visibleAttachments = attachments.filter((attachment) => !attachment.isInline);

  return (
    <div className="attachments-section">
      <div className="attachments-section__header">
        <h4 className="slide-panel__section-title">{t("eventEditor.attachments")}</h4>
        {event && canModify && (
          <>
            <input
              className="attachments-section__input"
              multiple
              onChange={(changeEvent) => {
                onAddFiles(changeEvent.currentTarget.files);
                changeEvent.currentTarget.value = "";
              }}
              ref={fileInputRef}
              type="file"
            />
            <button
              className="ghost-button attachments-section__add"
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
              type="button"
            >
              <UploadIcon />
              <span>{t("eventEditor.addFile")}</span>
            </button>
          </>
        )}
      </div>

      {!event && (
        <p className="attachments-section__note">{t("eventEditor.saveBeforeAttachments")}</p>
      )}
      {event && busy && <p className="attachments-section__note">{t("common.loading")}</p>}
      {event && !busy && visibleAttachments.length === 0 && (
        <p className="attachments-section__note">{t("eventEditor.noAttachments")}</p>
      )}

      {event && visibleAttachments.length > 0 && (
        <ul className="attachments-list">
          {visibleAttachments.map((attachment) => {
            const canDownload = attachment.attachmentType !== "reference";
            return (
              <li className="attachment-item" key={attachment.id}>
                <AttachmentIcon />
                <div className="attachment-item__content">
                  <button
                    className="attachment-item__name"
                    disabled={busy || !canDownload}
                    onClick={() => onOpen(attachment)}
                    title={canDownload ? attachment.name : t("eventEditor.attachmentUnsupported")}
                    type="button"
                  >
                    {attachment.name}
                  </button>
                  <div className="attachment-item__meta">
                    <span>{formatAttachmentSize(attachment.size)}</span>
                    {!canDownload && <span>{t("eventEditor.attachmentUnsupported")}</span>}
                  </div>
                </div>
                <div className="attachment-item__actions">
                  <button
                    aria-label={t("eventEditor.openAttachmentAria", { name: attachment.name })}
                    className="icon-button attachment-item__action"
                    disabled={busy || !canDownload}
                    onClick={() => onOpen(attachment)}
                    title={t("eventEditor.openAttachment")}
                    type="button"
                  >
                    <OpenAttachmentIcon />
                  </button>
                  <button
                    aria-label={t("eventEditor.downloadAttachmentAria", {
                      name: attachment.name,
                    })}
                    className="icon-button attachment-item__action"
                    disabled={busy || !canDownload}
                    onClick={() => onDownload(attachment)}
                    title={t("eventEditor.downloadAttachment")}
                    type="button"
                  >
                    <DownloadIcon />
                  </button>
                  {canModify && (
                    <button
                      aria-label={t("eventEditor.removeAttachmentAria", {
                        name: attachment.name,
                      })}
                      className="icon-button attachment-item__action attachment-item__action--danger"
                      disabled={busy}
                      onClick={() => onRemove(attachment)}
                      title={t("eventEditor.removeAttachment")}
                      type="button"
                    >
                      <TrashIcon />
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {errorMessage && <div className="attachments-section__error">{errorMessage}</div>}
    </div>
  );
}
function EventToolbar({
  busy,
  availableCategories,
  categoriesLoading,
  editedEvent,
  form,
  onChange,
  onDelete,
  onDuplicate,
  onForward,
  onSearchContacts,
  homeAccountId,
}: {
  busy: boolean;
  availableCategories: OutlookCategory[];
  categoriesLoading: boolean;
  editedEvent: CalendarEvent | null;
  form: EditorFormState;
  homeAccountId: null | string;
  onChange: React.Dispatch<React.SetStateAction<EditorFormState | null>>;
  onDelete?: () => void;
  onDuplicate: () => void;
  onForward: (args: ForwardEventArgs) => Promise<void>;
  onSearchContacts: (args: SearchContactsArgs) => Promise<ContactSuggestion[]>;
}) {
  const { t } = useTranslation();
  const [forwardComment, setForwardComment] = useState("");
  const [forwardRecipients, setForwardRecipients] = useState<EventParticipant[]>([]);
  const [forwardRecipientsInput, setForwardRecipientsInput] = useState("");
  const [isForwardPopupOpen, setIsForwardPopupOpen] = useState(false);
  const [openDropdown, setOpenDropdown] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!openDropdown && !isForwardPopupOpen) {
      return;
    }
    const container = containerRef.current;
    const panel = container?.querySelector<HTMLElement>(".event-toolbar__dropdown");
    if (!container || !panel) {
      return;
    }
    function position() {
      if (!container || !panel) {
        return;
      }
      const bounds = container.getBoundingClientRect();
      panel.style.maxWidth = `${Math.max(0, bounds.width - 16)}px`;
      panel.style.left = "0px";
      const anchor = panel.getBoundingClientRect();
      const left = Math.max(
        bounds.left + 8,
        Math.min(anchor.left, bounds.right - anchor.width - 8),
      );
      panel.style.left = `${left - anchor.left}px`;
    }
    position();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(position) : null;
    observer?.observe(container);
    observer?.observe(panel);
    window.addEventListener("resize", position);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", position);
    };
  }, [openDropdown, isForwardPopupOpen]);

  useEffect(() => {
    setForwardComment("");
    setForwardRecipients([]);
    setForwardRecipientsInput("");
    setIsForwardPopupOpen(false);
  }, [editedEvent?.calendarId, editedEvent?.id]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpenDropdown(null);
        setIsForwardPopupOpen(false);
      }
    }

    if (openDropdown || isForwardPopupOpen) {
      document.addEventListener("mousedown", handleClickOutside);
    }

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [isForwardPopupOpen, openDropdown]);

  const oneDayReminder = { value: "1440", label: t("eventEditor.reminderOneDay") };
  const reminderOptions = [
    { value: "0", label: t("reminder.zeroMinutes") },
    { value: "5", label: t("reminder.snooze5min") },
    { value: "10", label: t("reminder.snooze10min") },
    { value: "15", label: t("reminder.snooze15min") },
    { value: "30", label: t("reminder.snooze30min") },
    { value: "60", label: t("reminder.snooze1hour") },
    { value: "120", label: t("reminder.snooze2hours") },
    oneDayReminder,
  ];

  const showAsOptions = [
    { value: "busy", label: t("eventEditor.showAsBusy") },
    { value: "free", label: t("eventEditor.showAsFree") },
    { value: "tentative", label: t("eventEditor.showAsTentative") },
    { value: "oof", label: t("eventEditor.showAsOof") },
    { value: "workingElsewhere", label: t("eventEditor.showAsWorkingElsewhere") },
  ];

  const sensitivityOptions = [
    { value: "normal", label: t("eventEditor.sensitivityNormal") },
    { value: "personal", label: t("eventEditor.sensitivityPersonal") },
    { value: "private", label: t("eventEditor.sensitivityPrivate") },
    { value: "confidential", label: t("eventEditor.sensitivityConfidential") },
  ];

  const getShowAsLabel = () => {
    const option = showAsOptions.find((o) => o.value === form.showAs);
    return option?.label || form.showAs;
  };

  const getReminderLabel = () => {
    if (!form.isReminderOn) {
      return t("eventEditor.reminderDisabled");
    }
    if (form.reminderMinutesBeforeStart === oneDayReminder.value) {
      return oneDayReminder.label;
    }
    const minutes = Number(form.reminderMinutesBeforeStart);
    if (minutes === 0) {
      return t("reminder.zeroMinutes");
    }
    if (minutes < 60) {
      return t("reminder.minutes", { count: minutes });
    }
    if (minutes < 1440) {
      return t("reminder.hours", { count: Math.floor(minutes / 60) });
    }
    return t("reminder.snoozeTomorrow");
  };

  const getSensitivityLabel = () => {
    const option = sensitivityOptions.find((o) => o.value === form.sensitivity);
    return option?.label || form.sensitivity;
  };

  const getRecurrenceLabel = () =>
    form.recurrenceEnabled ? t("eventEditor.recurring") : t("eventEditor.tabs.event");

  const selectedCategories = form.categories;

  const categoryOptions = useMemo(
    () => buildCategoryOptions(availableCategories, selectedCategories),
    [availableCategories, selectedCategories],
  );

  const categoryTriggerLabel = useMemo(
    () => getCategoryTriggerLabel(selectedCategories, t),
    [selectedCategories, t],
  );

  const resolvedForwardRecipients = mergeAttendeesWithInput(
    forwardRecipients,
    forwardRecipientsInput,
    "required",
  );

  const sendForward = () => {
    if (!editedEvent) {
      return;
    }

    const toRecipients = resolvedForwardRecipients
      .map((recipient) => ({
        email: recipient.email,
        name: recipient.name,
      }))
      .filter((recipient): recipient is ForwardEventArgs["toRecipients"][number] =>
        Boolean(recipient.email),
      );

    if (toRecipients.length === 0) {
      return;
    }

    void onForward({
      calendarId: editedEvent.calendarId,
      comment: forwardComment.trim(),
      eventId: editedEvent.id,
      toRecipients,
    })
      .then(() => {
        setForwardComment("");
        setForwardRecipients([]);
        setForwardRecipientsInput("");
        setIsForwardPopupOpen(false);
      })
      .catch(() => undefined);
  };

  const toggleCategory = (displayName: string) => {
    const normalized = displayName.toLocaleLowerCase();
    const isSelected = selectedCategories.some((value) => value.toLocaleLowerCase() === normalized);
    if (isSelected) {
      updateForm(onChange, {
        categories: selectedCategories.filter((value) => value.toLocaleLowerCase() !== normalized),
      });
      return;
    }

    updateForm(onChange, {
      categories: [...selectedCategories, displayName],
    });
  };

  return (
    <div className="event-toolbar" ref={containerRef}>
      <div className="event-toolbar__dropdown-container">
        <button
          type="button"
          className={`event-toolbar__dropdown-trigger ${openDropdown === "recurrence" ? "event-toolbar__dropdown-trigger--open" : ""}`}
          onClick={() => {
            setIsForwardPopupOpen(false);
            setOpenDropdown(openDropdown === "recurrence" ? null : "recurrence");
          }}
          title={getRecurrenceLabel()}
        >
          <span className="event-toolbar__dropdown-label">{getRecurrenceLabel()}</span>
          <ChevronDownIcon
            className={`event-toolbar__dropdown-arrow ${openDropdown === "recurrence" ? "expanded" : ""}`}
          />
        </button>
        {openDropdown === "recurrence" && (
          <div className="event-toolbar__dropdown">
            <button
              type="button"
              className={`event-toolbar__dropdown-item ${!form.recurrenceEnabled ? "event-toolbar__dropdown-item--selected" : ""}`}
              onClick={() => {
                updateForm(onChange, { recurrenceEnabled: false });
                setOpenDropdown(null);
              }}
            >
              {t("eventEditor.tabs.event")}
            </button>
            <button
              type="button"
              className={`event-toolbar__dropdown-item ${form.recurrenceEnabled ? "event-toolbar__dropdown-item--selected" : ""}`}
              onClick={() => {
                updateForm(onChange, { recurrenceEnabled: true });
                setOpenDropdown(null);
              }}
            >
              {t("eventEditor.recurring")}
            </button>
          </div>
        )}
      </div>

      <div className="event-toolbar__separator" />

      {editedEvent && (
        <>
          <div className="event-toolbar__action-container">
            <button
              type="button"
              aria-expanded={isForwardPopupOpen}
              className={`event-toolbar__button ${isForwardPopupOpen ? "event-toolbar__button--open" : ""}`}
              disabled={busy}
              onClick={() => {
                setOpenDropdown(null);
                setIsForwardPopupOpen((current) => !current);
              }}
              title={t("eventEditor.forward")}
            >
              <ForwardIcon />
              <span>{t("eventEditor.forward")}</span>
            </button>
            {isForwardPopupOpen && (
              <div className="event-toolbar__dropdown event-toolbar__popup">
                <label className="field field--full event-toolbar__popup-field">
                  <span>{t("eventEditor.forwardRecipients")}</span>
                  <AttendeePillsInput
                    attendees={forwardRecipients}
                    disabled={busy}
                    homeAccountId={homeAccountId}
                    inputValue={forwardRecipientsInput}
                    label={t("eventEditor.forwardRecipients")}
                    onCommit={(value) => {
                      setForwardRecipients((current) =>
                        mergeAttendeesWithInput(current, value, "required"),
                      );
                      setForwardRecipientsInput("");
                    }}
                    onInputChange={setForwardRecipientsInput}
                    onRemove={(index) =>
                      setForwardRecipients((current) =>
                        current.filter((_, recipientIndex) => recipientIndex !== index),
                      )
                    }
                    onSearchContacts={onSearchContacts}
                    removeLabel={t("eventEditor.removeAttendee")}
                    selectedAttendees={forwardRecipients}
                  />
                </label>
                <label className="field field--full event-toolbar__popup-field">
                  <span>{t("eventEditor.comment")}</span>
                  <textarea
                    spellCheck
                    disabled={busy}
                    onChange={(event) => setForwardComment(event.target.value)}
                    rows={4}
                    value={forwardComment}
                  />
                </label>
                <div className="event-toolbar__popup-actions">
                  <button
                    className="ghost-button"
                    disabled={busy}
                    onClick={() => setIsForwardPopupOpen(false)}
                    type="button"
                  >
                    {t("common.cancel")}
                  </button>
                  <button
                    className="primary-button"
                    disabled={busy || resolvedForwardRecipients.length === 0}
                    onClick={sendForward}
                    type="button"
                  >
                    {t("eventEditor.sendForward")}
                  </button>
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {onDelete && (
        <button
          type="button"
          className="event-toolbar__button event-toolbar__button--danger"
          onClick={onDelete}
          title={t("common.delete")}
        >
          <TrashIcon />
          <span>{t("common.delete")}</span>
        </button>
      )}

      <button
        type="button"
        className="event-toolbar__button"
        onClick={onDuplicate}
        title={t("eventEditor.clone")}
      >
        <CopyIcon />
        <span>{t("eventEditor.clone")}</span>
      </button>

      <div className="event-toolbar__separator" />

      <div className="event-toolbar__dropdown-container">
        <button
          type="button"
          className={`event-toolbar__dropdown-trigger ${openDropdown === "showAs" ? "event-toolbar__dropdown-trigger--open" : ""}`}
          onClick={() => {
            setIsForwardPopupOpen(false);
            setOpenDropdown(openDropdown === "showAs" ? null : "showAs");
          }}
          title={getShowAsLabel()}
        >
          <ShowAsIcon />
          <span className="event-toolbar__dropdown-label">{getShowAsLabel()}</span>
          <ChevronDownIcon
            className={`event-toolbar__dropdown-arrow ${openDropdown === "showAs" ? "expanded" : ""}`}
          />
        </button>
        {openDropdown === "showAs" && (
          <div className="event-toolbar__dropdown">
            {showAsOptions.map((option) => (
              <button
                key={option.value}
                type="button"
                className={`event-toolbar__dropdown-item ${form.showAs === option.value ? "event-toolbar__dropdown-item--selected" : ""}`}
                onClick={() => {
                  updateForm(onChange, { showAs: option.value as EditorFormState["showAs"] });
                  setOpenDropdown(null);
                }}
              >
                {option.label}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="event-toolbar__dropdown-container">
        <button
          type="button"
          className={`event-toolbar__dropdown-trigger ${openDropdown === "reminder" ? "event-toolbar__dropdown-trigger--open" : ""}`}
          onClick={() => {
            setIsForwardPopupOpen(false);
            setOpenDropdown(openDropdown === "reminder" ? null : "reminder");
          }}
          title={getReminderLabel()}
        >
          <BellIcon />
          <span className="event-toolbar__dropdown-label">{getReminderLabel()}</span>
          <ChevronDownIcon
            className={`event-toolbar__dropdown-arrow ${openDropdown === "reminder" ? "expanded" : ""}`}
          />
        </button>
        {openDropdown === "reminder" && (
          <div className="event-toolbar__dropdown">
            <label className="event-toolbar__dropdown-checkbox">
              <input
                type="checkbox"
                checked={form.isReminderOn}
                onChange={(e) => updateForm(onChange, { isReminderOn: e.target.checked })}
              />
              <span>{t("eventEditor.desktopReminder")}</span>
            </label>
            {form.isReminderOn && <div className="event-toolbar__dropdown-divider" />}
            {form.isReminderOn &&
              reminderOptions.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={`event-toolbar__dropdown-item ${form.reminderMinutesBeforeStart === option.value ? "event-toolbar__dropdown-item--selected" : ""}`}
                  onClick={() => {
                    updateForm(onChange, { reminderMinutesBeforeStart: option.value });
                    setOpenDropdown(null);
                  }}
                >
                  {option.label}
                </button>
              ))}
          </div>
        )}
      </div>

      <div className="event-toolbar__dropdown-container">
        <button
          type="button"
          className={`event-toolbar__dropdown-trigger ${openDropdown === "categories" ? "event-toolbar__dropdown-trigger--open" : ""}`}
          onClick={() => {
            setIsForwardPopupOpen(false);
            setOpenDropdown(openDropdown === "categories" ? null : "categories");
          }}
          title={t("eventEditor.categories")}
        >
          <TagIconColored
            selectedCategories={selectedCategories}
            categoryOptions={categoryOptions}
          />
          <span className="event-toolbar__dropdown-label">{categoryTriggerLabel}</span>
          <ChevronDownIcon
            className={`event-toolbar__dropdown-arrow ${openDropdown === "categories" ? "expanded" : ""}`}
          />
        </button>
        {openDropdown === "categories" && (
          <div className="event-toolbar__dropdown event-toolbar__dropdown--categories">
            <div className="event-toolbar__dropdown-heading">{categoryTriggerLabel}</div>
            {categoriesLoading && (
              <div className="event-toolbar__dropdown-note">{t("common.loading")}</div>
            )}
            {!categoriesLoading && categoryOptions.length === 0 && (
              <div className="event-toolbar__dropdown-note">{t("eventEditor.categoriesEmpty")}</div>
            )}
            {!categoriesLoading &&
              categoryOptions.map((category) => {
                const selected = selectedCategories.some(
                  (value) => value.toLocaleLowerCase() === category.displayName.toLocaleLowerCase(),
                );
                return (
                  <button
                    key={category.displayName}
                    type="button"
                    className={`event-toolbar__dropdown-item event-toolbar__dropdown-item--category ${selected ? "event-toolbar__dropdown-item--selected" : ""}`}
                    onClick={() => toggleCategory(category.displayName)}
                  >
                    <TagSwatchIcon color={category.color} />
                    <span className="event-toolbar__category-name">{category.displayName}</span>
                    {selected && <CheckIcon className="event-toolbar__category-check" />}
                  </button>
                );
              })}
          </div>
        )}
      </div>

      <div className="event-toolbar__dropdown-container">
        <button
          type="button"
          className={`event-toolbar__dropdown-trigger ${openDropdown === "sensitivity" ? "event-toolbar__dropdown-trigger--open" : ""}`}
          onClick={() => {
            setIsForwardPopupOpen(false);
            setOpenDropdown(openDropdown === "sensitivity" ? null : "sensitivity");
          }}
          title={getSensitivityLabel()}
        >
          <LockIcon />
          <span className="event-toolbar__dropdown-label">{getSensitivityLabel()}</span>
          <ChevronDownIcon
            className={`event-toolbar__dropdown-arrow ${openDropdown === "sensitivity" ? "expanded" : ""}`}
          />
        </button>
        {openDropdown === "sensitivity" && (
          <div className="event-toolbar__dropdown">
            {sensitivityOptions.map((option) => (
              <button
                key={option.value}
                type="button"
                className={`event-toolbar__dropdown-item ${form.sensitivity === option.value ? "event-toolbar__dropdown-item--selected" : ""}`}
                onClick={() => {
                  updateForm(onChange, {
                    sensitivity: option.value as EditorFormState["sensitivity"],
                  });
                  setOpenDropdown(null);
                }}
              >
                {option.label}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function TimeSelect({
  disabled,
  floating = false,
  onChange,
  options,
  scrollToSelected,
  value,
}: {
  disabled: boolean;
  floating?: boolean;
  onChange: (value: string) => void;
  options: { label: string; value: string }[];
  scrollToSelected: boolean;
  value: string;
}) {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const containerRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setDraft((current) => (current === value ? current : value));
  }, [value]);

  useEffect(() => {
    if (disabled) {
      setIsOpen(false);
    }
  }, [disabled]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent | FocusEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }

    if (isOpen) {
      document.addEventListener("mousedown", handleClickOutside);
      document.addEventListener("focusin", handleClickOutside);
    }

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("focusin", handleClickOutside);
    };
  }, [isOpen]);

  useLayoutEffect(() => {
    if (!isOpen || !floating || !dropdownRef.current) {
      return;
    }
    const dropdown = dropdownRef.current;
    dropdown.showPopover?.();
    function position(): void {
      const anchor = containerRef.current?.getBoundingClientRect();
      if (!anchor) {
        return;
      }
      const below = Math.max(0, window.innerHeight - anchor.bottom - 12);
      const above = Math.max(0, anchor.top - 12);
      const openBelow = below >= 188 || below >= above;
      const height = Math.min(188, openBelow ? below : above);
      const width = Math.min(Math.max(anchor.width, 120), window.innerWidth - 16);
      dropdown.style.width = `${width}px`;
      dropdown.style.left = `${Math.max(8, Math.min(anchor.left, window.innerWidth - width - 8))}px`;
      dropdown.style.top = `${openBelow ? anchor.bottom + 4 : anchor.top - height - 4}px`;
      listRef.current?.style.setProperty("max-height", `${Math.max(0, height - 2)}px`);
    }
    position();
    const observer = new ResizeObserver(position);
    observer.observe(containerRef.current!);
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    };
  }, [isOpen, floating]);

  useEffect(() => {
    if (isOpen && listRef.current) {
      if (scrollToSelected) {
        const selectedOption = listRef.current.querySelector('[data-selected="true"]');
        if (selectedOption) {
          const list = listRef.current;
          const selectedRect = selectedOption.getBoundingClientRect();
          list.scrollTop +=
            selectedRect.top -
            list.getBoundingClientRect().top -
            (list.clientHeight - selectedRect.height) / 2;
        }
      } else {
        listRef.current.scrollTop = 0;
      }
    }
  }, [isOpen, scrollToSelected]);

  function commitDraft(): void {
    if (disabled || draft === value) {
      return;
    }
    const parsed = parseTimeInput(draft);
    if (parsed === null) {
      setDraft(value);
      return;
    }
    if (parsed !== value) {
      onChange(parsed);
    }
    setDraft(parsed);
  }

  return (
    <div className="time-select" ref={containerRef}>
      <div className="time-select__trigger">
        <input
          className="time-select__input"
          disabled={disabled}
          inputMode="numeric"
          onBlur={commitDraft}
          onChange={(event) => setDraft(event.target.value)}
          onFocus={() => setIsOpen(true)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              commitDraft();
              setIsOpen(false);
              inputRef.current?.blur();
            } else if (event.key === "Escape") {
              event.preventDefault();
              if (isOpen) {
                event.stopPropagation();
              }
              setDraft(value);
              setIsOpen(false);
              inputRef.current?.blur();
            } else if (event.key === "ArrowDown" && !isOpen) {
              setIsOpen(true);
            }
          }}
          ref={inputRef}
          type="text"
          value={draft}
        />
        <button
          aria-label={t("eventEditor.toggleTimeOptions")}
          className="time-select__chevron"
          disabled={disabled}
          onClick={() => {
            inputRef.current?.focus({ preventScroll: true });
            setIsOpen(!isOpen);
          }}
          onMouseDown={(event) => event.preventDefault()}
          type="button"
        >
          <ChevronDownIcon className={isOpen ? "expanded" : ""} />
        </button>
      </div>
      {isOpen && !disabled && (
        <div
          className="time-select__dropdown"
          popover={floating ? "manual" : undefined}
          ref={dropdownRef}
        >
          <div className="time-select__list" ref={listRef}>
            {options.map((opt) => (
              <button
                className={`time-select__option ${opt.value === value ? "time-select__option--selected" : ""}`}
                data-selected={opt.value === value}
                key={opt.value}
                onClick={() => {
                  setDraft(opt.value);
                  onChange(opt.value);
                  setIsOpen(false);
                }}
                onMouseDown={(event) => event.preventDefault()}
                type="button"
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function generateTimeOptions(): { label: string; value: string }[] {
  const options: { label: string; value: string }[] = [];
  for (let h = 0; h < 24; h++) {
    for (const m of [0, 15, 30, 45]) {
      const hour = h.toString().padStart(2, "0");
      const minute = m.toString().padStart(2, "0");
      const value = `${hour}:${minute}`;
      options.push({ label: value, value });
    }
  }
  return options;
}

function parseTimeToMinutes(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}

export function parseTimeInput(raw: string): null | string {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) {
    return null;
  }

  const match = trimmed.match(/^(\d{1,4})(?::(\d{1,2}))?\s*(am|pm)?$/);
  if (!match) {
    return null;
  }

  const [, digits, minutesPart, period] = match;
  let hours = 0;
  let minutes = 0;

  if (minutesPart === undefined) {
    if (digits.length <= 2) {
      hours = Number(digits);
    } else if (digits.length === 3) {
      hours = Number(digits.slice(0, 1));
      minutes = Number(digits.slice(1));
    } else {
      hours = Number(digits.slice(0, 2));
      minutes = Number(digits.slice(2));
    }
  } else {
    if (digits.length > 2) {
      return null;
    }
    hours = Number(digits);
    minutes = Number(minutesPart.padStart(2, "0"));
  }

  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) {
    return null;
  }

  if (period) {
    if (hours < 1 || hours > 12) {
      return null;
    }
    if (period === "am") {
      hours = hours === 12 ? 0 : hours;
    } else {
      hours = hours === 12 ? 12 : hours + 12;
    }
  }

  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    return null;
  }

  return `${hours.toString().padStart(2, "0")}:${minutes.toString().padStart(2, "0")}`;
}

function dateInputToDate(value: string): Date {
  return new Date(`${value}T00:00:00`);
}

function formatDateInput(date: Date): string {
  const year = date.getFullYear().toString().padStart(4, "0");
  const month = (date.getMonth() + 1).toString().padStart(2, "0");
  const day = date.getDate().toString().padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function addDaysToDateInput(value: string, days: number): string {
  const date = dateInputToDate(value);
  date.setDate(date.getDate() + days);
  return formatDateInput(date);
}

function daysBetweenDateInputs(from: string, to: string): number {
  const fromDate = dateInputToDate(from);
  const toDate = dateInputToDate(to);
  return Math.round((toDate.getTime() - fromDate.getTime()) / (24 * 60 * 60 * 1000));
}

function minutesToTime(minutes: number): string {
  const h = Math.floor(minutes / 60) % 24;
  const m = minutes % 60;
  return `${h.toString().padStart(2, "0")}:${m.toString().padStart(2, "0")}`;
}

function formatDurationLabel(
  startMinutes: number,
  endMinutes: number,
  t: (key: string, options?: Record<string, unknown>) => string,
): string {
  const diff = endMinutes - startMinutes;
  const hours = Math.floor(diff / 60);
  const mins = diff % 60;

  if (hours === 0) {
    return `(+${t("reminder.minutes", { count: mins })})`;
  }
  if (mins === 0) {
    return `(+${t("reminder.hours", { count: hours })})`;
  }
  return `(+${hours}h ${mins}min)`;
}

export const TIME_OPTIONS = generateTimeOptions();

function AssistantTimeControls({
  disabled,
  form,
  onChange,
  onDateChange,
  timeFormat,
}: {
  disabled: boolean;
  form: EditorFormState;
  onChange: React.Dispatch<React.SetStateAction<EditorFormState | null>>;
  onDateChange: (date: string) => void;
  timeFormat: UserSettings["timeFormat"];
}) {
  const { t } = useTranslation();
  const options = TIME_OPTIONS.filter((option) => ["00", "30"].includes(option.value.slice(3))).map(
    (option) => ({
      ...option,
      label: formatLocalizedDate(
        new Date(`${form.startInput.slice(0, 10)}T${option.value}`),
        { hour: "2-digit", minute: "2-digit" },
        timeFormat,
      ),
    }),
  );
  const startTime = form.startInput.slice(11, 16) || "09:00",
    endTime = form.endInput.slice(11, 16) || "09:30";
  return (
    <>
      <div className="field scheduling-assistant__date-control">
        <label htmlFor="assistant-date">{t("eventEditor.startDate")}</label>
        <DatePicker
          id="assistant-date"
          label={t("eventEditor.startDate")}
          value={form.startInput.slice(0, 10)}
          disabled={disabled}
          onChange={onDateChange}
        />
      </div>
      <label className="field scheduling-assistant__time-control">
        <span>{t("eventEditor.startTime")}</span>
        <TimeSelect
          disabled={disabled || form.allDay}
          value={startTime}
          options={options}
          scrollToSelected
          onChange={(value) => {
            const target = Date.parse(
              snapPlannerRange(`${form.startInput.slice(0, 10)}T${value}`, form.endInput)
                .startInput,
            );
            updateForm(onChange, movePlannerRange(form.startInput, form.endInput, target));
          }}
        />
      </label>
      <label className="field scheduling-assistant__time-control">
        <span>{t("eventEditor.endTime")}</span>
        <TimeSelect
          disabled={disabled || form.allDay}
          value={endTime}
          options={options}
          scrollToSelected
          onChange={(value) => {
            let finish = new Date(`${form.endInput.slice(0, 10)}T${value}`);
            const from = Date.parse(form.startInput);
            if (finish.getTime() <= from) {
              finish = new Date(`${form.startInput.slice(0, 10)}T${value}`);
              finish.setDate(finish.getDate() + 1);
            }
            updateForm(
              onChange,
              snapPlannerRange(form.startInput, toPlannerInput(finish.getTime())),
            );
          }}
        />
      </label>
      <div className="field scheduling-assistant__date-control">
        <label htmlFor="assistant-end-date">{t("eventEditor.assistant.endDate")}</label>
        <DatePicker
          id="assistant-end-date"
          label={t("eventEditor.assistant.endDate")}
          value={form.endInput.slice(0, 10)}
          disabled={disabled}
          onChange={(date) => {
            const range = {
              startInput: form.startInput,
              endInput: form.allDay ? date : `${date}${form.endInput.slice(10, 16)}`,
            };
            if (Date.parse(range.endInput) >= Date.parse(range.startInput)) {
              updateForm(
                onChange,
                form.allDay ? range : snapPlannerRange(range.startInput, range.endInput),
              );
            }
          }}
        />
      </div>
      <label className="teams-toggle scheduling-assistant__all-day">
        <input
          type="checkbox"
          role="switch"
          checked={form.allDay}
          disabled={disabled}
          onChange={(event) => {
            if (event.target.checked) {
              updateForm(onChange, toggleAllDayForm(form, true));
            } else {
              const range = snapPlannerRange(
                `${form.startInput.slice(0, 10)}T09:00`,
                `${form.endInput.slice(0, 10)}T09:30`,
              );
              updateForm(onChange, { allDay: false, ...range });
            }
          }}
        />
        <span className="toggle-slider" />
        <span>{t("eventEditor.allDay")}</span>
      </label>
    </>
  );
}

function SchedulingSection({
  disabled,
  form,
  onChange,
  timeFormat,
  action,
}: {
  disabled: boolean;
  form: EditorFormState;
  onChange: React.Dispatch<React.SetStateAction<EditorFormState | null>>;
  timeFormat: UserSettings["timeFormat"];
  action?: React.ReactNode;
}) {
  const { t } = useTranslation();
  const [isExpanded, setIsExpanded] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const summaryText = formatDateRangeSummary(
    form.startInput,
    form.endInput,
    form.allDay,
    timeFormat,
    t,
  );

  const extractDate = (input: string) => input.slice(0, 10);
  const extractTime = (input: string) => input.slice(11, 16);
  const combineDateTime = (date: string, time: string) => `${date}T${time}`;

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsExpanded(false);
      }
    }

    if (isExpanded) {
      document.addEventListener("mousedown", handleClickOutside);
    }

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [isExpanded]);

  const startTime = extractTime(form.startInput) || "00:00";
  const endTime = extractTime(form.endInput) || "00:30";
  const startTimeMinutes = parseTimeToMinutes(startTime);
  const endTimeMinutes = parseTimeToMinutes(endTime);
  const minimumEndMinutes = startTimeMinutes + 15;
  const endTimeOptions = useMemo(
    () =>
      TIME_OPTIONS.map((opt) => ({
        ...opt,
        minutes: parseTimeToMinutes(opt.value),
      }))
        .filter((opt) => opt.minutes >= minimumEndMinutes)
        .map((opt) => ({
          label: `${opt.label} ${formatDurationLabel(startTimeMinutes, opt.minutes, t)}`,
          value: opt.value,
        })),
    [minimumEndMinutes, startTimeMinutes, t],
  );

  const startTimeOptions = useMemo(() => {
    const exists = TIME_OPTIONS.some((opt) => opt.value === startTime);
    if (exists) {
      return TIME_OPTIONS;
    }
    return [{ label: startTime, value: startTime }, ...TIME_OPTIONS];
  }, [startTime]);

  const endTimeOptionsWithCurrent = useMemo(() => {
    const exists = endTimeOptions.some((opt) => opt.value === endTime);
    if (exists) {
      return endTimeOptions;
    }
    const durationLabel = formatDurationLabel(startTimeMinutes, endTimeMinutes, t);
    return [{ label: `${endTime} ${durationLabel}`, value: endTime }, ...endTimeOptions];
  }, [endTime, endTimeOptions, startTimeMinutes, endTimeMinutes, t]);

  const handleStartTimeChange = (newTime: string) => {
    const currentDate = extractDate(form.startInput);
    const newStartMinutes = parseTimeToMinutes(newTime);
    const currentEndDayOffset = daysBetweenDateInputs(
      extractDate(form.startInput),
      extractDate(form.endInput),
    );
    const currentEndMinutes = endTimeMinutes + currentEndDayOffset * 24 * 60;
    const duration = currentEndMinutes - startTimeMinutes;
    const newEndMinutes = newStartMinutes + duration;
    const daysToAdd = Math.floor(newEndMinutes / (24 * 60));
    const adjustedEndDate = addDaysToDateInput(currentDate, daysToAdd);
    const adjustedEndTime = minutesToTime(newEndMinutes % (24 * 60));
    const newEndInput = combineDateTime(adjustedEndDate, adjustedEndTime);

    onChange((current) =>
      current
        ? { ...current, startInput: combineDateTime(currentDate, newTime), endInput: newEndInput }
        : current,
    );
  };

  const handleEndTimeChange = (newTime: string) => {
    const existingDayOffset = daysBetweenDateInputs(
      extractDate(form.startInput),
      extractDate(form.endInput),
    );
    const endDate = addDaysToDateInput(extractDate(form.startInput), existingDayOffset);
    onChange((current) =>
      current ? { ...current, endInput: combineDateTime(endDate, newTime) } : current,
    );
  };

  return (
    <div className="scheduling-section" ref={containerRef}>
      <div className="scheduling-row">
        <ClockIcon />
        <button
          type="button"
          className="scheduling-summary"
          onClick={() => setIsExpanded(!isExpanded)}
          disabled={disabled}
        >
          <span className="scheduling-summary__text">{summaryText}</span>
          <ChevronDownIcon
            className={`scheduling-summary__arrow ${isExpanded ? "expanded" : ""}`}
          />
        </button>
        {action}
      </div>

      {isExpanded && (
        <div className="scheduling-dropdown">
          <div className="scheduling-dropdown__row">
            <div className="field scheduling-field scheduling-field--date">
              <label htmlFor="event-start-date">{t("eventEditor.startDate")}</label>
              <DatePicker
                id="event-start-date"
                label={t("eventEditor.startDate")}
                disabled={disabled}
                onChange={(newStartDate) => {
                  const previousStartDate = extractDate(form.startInput);
                  const previousEndDate = extractDate(form.endInput);
                  const currentTime = extractTime(form.startInput) || "00:00";
                  const endTime = extractTime(form.endInput) || "00:30";
                  const dayDelta = daysBetweenDateInputs(previousStartDate, newStartDate);
                  const newEndDate = addDaysToDateInput(previousEndDate, dayDelta);
                  onChange((current) =>
                    current
                      ? {
                          ...current,
                          startInput: combineDateTime(newStartDate, currentTime),
                          endInput: combineDateTime(newEndDate, endTime),
                        }
                      : current,
                  );
                }}
                value={extractDate(form.startInput)}
              />
            </div>
            <label className="field scheduling-field scheduling-field--time">
              <span>{t("eventEditor.startTime")}</span>
              <TimeSelect
                disabled={disabled || form.allDay}
                onChange={handleStartTimeChange}
                options={startTimeOptions}
                scrollToSelected
                value={startTime}
              />
            </label>
            <label className="field scheduling-field scheduling-field--time scheduling-field--time-end">
              <span>{t("eventEditor.endTime")}</span>
              <TimeSelect
                disabled={disabled || form.allDay}
                onChange={handleEndTimeChange}
                options={endTimeOptionsWithCurrent}
                scrollToSelected={false}
                value={endTime}
              />
            </label>
          </div>

          <div className="scheduling-dropdown__options">
            <label className="checkbox-field scheduling-option">
              <input
                checked={form.allDay}
                disabled={disabled}
                onChange={(event) =>
                  updateForm(onChange, toggleAllDayForm(form, event.target.checked))
                }
                type="checkbox"
              />
              <span>{t("eventEditor.allDay")}</span>
            </label>
            <label className="checkbox-field scheduling-option">
              <input
                checked={form.recurrenceEnabled}
                disabled={disabled}
                onChange={(event) =>
                  updateForm(onChange, { recurrenceEnabled: event.target.checked })
                }
                type="checkbox"
              />
              <span>{t("eventEditor.recurringEvent")}</span>
            </label>
          </div>

          {form.recurrenceEnabled && (
            <div className="scheduling-dropdown__recurrence">
              <RecurrenceFields disabled={disabled} form={form} onChange={onChange} />
            </div>
          )}

          <CollapsibleSection title={t("eventEditor.optionalScheduling")}>
            <div className="dialog-grid dialog-grid--compact">
              <label className="checkbox-field">
                <input
                  checked={form.allowNewTimeProposals}
                  disabled={disabled}
                  onChange={(event) =>
                    updateForm(onChange, { allowNewTimeProposals: event.target.checked })
                  }
                  type="checkbox"
                />
                <span>{t("eventEditor.allowNewTimeProposals")}</span>
              </label>
              <label className="checkbox-field field--full">
                <input
                  checked={form.responseRequested}
                  disabled={disabled}
                  onChange={(event) =>
                    updateForm(onChange, { responseRequested: event.target.checked })
                  }
                  type="checkbox"
                />
                <span>{t("eventEditor.responseRequested")}</span>
              </label>
            </div>
          </CollapsibleSection>
        </div>
      )}
    </div>
  );
}

function AttendeesSection({
  attendees,
  disabled,
  onChange,
}: {
  attendees: EventParticipant[];
  disabled: boolean;
  onChange: (attendees: EventParticipant[]) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="dialog-grid dialog-grid--single">
      {attendees.length > 0 && (
        <div className="attendee-row attendee-row--header">
          <span className="attendee-row__header-cell">{t("eventEditor.attendeeEmail")}</span>
          <span className="attendee-row__header-cell">{t("eventEditor.attendeeType")}</span>
          <span className="attendee-row__header-cell">{t("eventEditor.attendeeResponse")}</span>
          <span className="attendee-row__header-cell attendee-row__header-cell--action" />
        </div>
      )}
      {attendees.map((attendee, index) => (
        <div className="attendee-row" key={`${attendee.email ?? "attendee"}-${index}`}>
          <input
            className="attendee-row__email"
            disabled={disabled}
            onChange={(event) =>
              onChange(updateAttendee(attendees, index, { email: event.target.value || null }))
            }
            placeholder={t("eventEditor.attendeeEmail")}
            type="email"
            value={attendee.email ?? ""}
          />
          <select
            className="attendee-row__type"
            disabled={disabled}
            onChange={(event) =>
              onChange(
                updateAttendee(attendees, index, {
                  type: event.target.value as EventParticipant["type"],
                }),
              )
            }
            value={attendee.type}
          >
            <option value="required">{t("eventEditor.attendeeTypeRequired")}</option>
            <option value="optional">{t("eventEditor.attendeeTypeOptional")}</option>
          </select>
          <span className={`attendee-row__status ${getAttendeeResponseClass(attendee)}`}>
            {getAttendeeResponseLabel(t, attendee)}
          </span>
          <button
            className="icon-button icon-button--danger attendee-row__remove"
            disabled={disabled}
            onClick={() =>
              onChange(attendees.filter((_, attendeeIndex) => attendeeIndex !== index))
            }
            type="button"
            aria-label={t("eventEditor.removeAttendee")}
          >
            <CloseIcon />
          </button>
        </div>
      ))}
      <button
        className="ghost-button"
        disabled={disabled}
        onClick={() =>
          onChange([
            ...attendees,
            { email: null, name: null, response: null, status: null, type: "required" },
          ])
        }
        type="button"
      >
        {t("eventEditor.addAttendee")}
      </button>
    </div>
  );
}

function TeamsSection({
  disabled,
  event,
  form,
  onChange,
}: {
  disabled: boolean;
  event: CalendarEvent | null;
  form: EditorFormState;
  onChange: React.Dispatch<React.SetStateAction<EditorFormState | null>>;
}) {
  const { t } = useTranslation();
  return (
    <div className="teams-section">
      <TeamsIcon />
      <label className="teams-toggle">
        <input
          checked={form.isOnlineMeeting}
          disabled={disabled}
          onChange={(eventValue) =>
            updateForm(onChange, { isOnlineMeeting: eventValue.target.checked })
          }
          type="checkbox"
        />
        <span className="toggle-slider" />
        <span className="teams-toggle__label">{t("eventEditor.teamsMeeting")}</span>
      </label>
    </div>
  );
}

function getEventIdentity(event: CalendarEvent | null): string {
  if (!event) {
    return "";
  }

  return JSON.stringify([
    event.calendarId,
    event.id,
    event.start,
    event.end,
    event.seriesMasterId,
    event.cancelled,
  ]);
}

function AttendeesSidebar({
  busy,
  event,
  attendees,
  form,
  homeAccountId,
  onDelete,
  onFindAcceptConflicts,
  organizer,
  onRespond,
  onResponseCommentChange,
  syncWindow,
  timeFormat,
}: {
  busy: boolean;
  event: CalendarEvent | null;
  attendees: EventParticipant[];
  form: EditorFormState;
  homeAccountId: string | undefined;
  onDelete: (event: CalendarEvent, targetEventId?: string) => Promise<void>;
  onFindAcceptConflicts: (target: CalendarOverlapTarget) => Promise<CalendarEvent[]>;
  organizer: EventParticipant | null;
  onRespond: (
    event: CalendarEvent,
    action: EventResponseAction,
    comment: string,
    sendResponse: boolean,
    targetEventId?: string,
  ) => Promise<void>;
  onResponseCommentChange: (value: string) => void;
  syncWindow?: null | SyncWindowDays;
  timeFormat: UserSettings["timeFormat"];
}) {
  const { t } = useTranslation();
  const [checkingOverlap, setCheckingOverlap] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({
    accepted: true,
    tentative: true,
    declined: false,
    pending: true,
  });
  const [openResponseMenu, setOpenResponseMenu] = useState<
    "accept" | "silentAccept" | "decline" | "other" | null
  >(null);
  const [overlapConflicts, setOverlapConflicts] = useState<CalendarEvent[]>([]);
  const [overlapError, setOverlapError] = useState<null | string>(null);
  const [pendingResponse, setPendingResponse] = useState<PendingEventResponse | null>(null);
  const eventIdentity = getEventIdentity(event);
  const eventIdentityRef = useRef(eventIdentity);
  const responseActionsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    eventIdentityRef.current = eventIdentity;
    setCheckingOverlap(false);
    setOverlapConflicts([]);
    setOverlapError(null);
    setPendingResponse(null);
    setOpenResponseMenu(null);
  }, [eventIdentity]);

  useEffect(() => {
    function handleClickOutside(clickEvent: MouseEvent) {
      if (
        responseActionsRef.current &&
        !responseActionsRef.current.contains(clickEvent.target as Node)
      ) {
        setOpenResponseMenu(null);
      }
    }

    if (openResponseMenu) {
      document.addEventListener("mousedown", handleClickOutside);
    }

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [openResponseMenu]);

  const toggleGroup = (group: string) => {
    setExpandedGroups((prev) => ({ ...prev, [group]: !prev[group] }));
  };

  // Group attendees by response status
  const groupedAttendees = {
    accepted: attendees.filter((attendee) => getEffectiveAttendeeResponse(attendee) === "accepted"),
    tentative: attendees.filter(
      (attendee) => getEffectiveAttendeeResponse(attendee) === "tentative",
    ),
    declined: attendees.filter((attendee) => getEffectiveAttendeeResponse(attendee) === "declined"),
    pending: attendees.filter((attendee) => {
      const response = getEffectiveAttendeeResponse(attendee);
      return !response || response === "none";
    }),
  };

  const getGroupLabel = (group: string, count: number): string => {
    switch (group) {
      case "accepted": {
        return t("eventEditor.responseGroupAccepted", { count });
      }
      case "tentative": {
        return t("eventEditor.responseGroupTentative", { count });
      }
      case "declined": {
        return t("eventEditor.responseGroupDeclined", { count });
      }
      case "pending": {
        return t("eventEditor.responseGroupPending", { count });
      }
      default: {
        return "";
      }
    }
  };

  const getAttendeeAvatarClass = (response: string | null | undefined): string => {
    switch (normalizeResponseValue(response)) {
      case "accepted": {
        return "attendees-sidebar__attendee-avatar--accepted";
      }
      case "declined": {
        return "attendees-sidebar__attendee-avatar--declined";
      }
      case "tentative": {
        return "attendees-sidebar__attendee-avatar--tentative";
      }
      default: {
        return "attendees-sidebar__attendee-avatar--pending";
      }
    }
  };

  const getInitials = (name: string | null, email: string | null): string => {
    if (name) {
      return name
        .split(" ")
        .map((n) => n[0])
        .join("")
        .slice(0, 2)
        .toUpperCase();
    }
    if (email) {
      return email.slice(0, 2).toUpperCase();
    }
    return "?";
  };

  const formatSentTime = (event: CalendarEvent | null): string => {
    if (!event?.lastModifiedDateTime) {
      return "";
    }
    const date = new Date(event.lastModifiedDateTime);
    return formatLocalizedDate(
      date,
      {
        weekday: "long",
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      },
      timeFormat,
    );
  };

  const displayOrganizer = event?.organizer ?? organizer;
  const isRecurringAttendeeEvent = Boolean(event?.seriesMasterId);
  const choosingAcceptScope = openResponseMenu === "accept" || openResponseMenu === "silentAccept";
  const showResponseActions = Boolean(event && !event.isOrganizer && !event.cancelled);
  const advancedResponseOptions: {
    action: EventResponseAction;
    label: string;
    sendResponse: boolean;
  }[] = [
    {
      action: "tentative",
      label: t("eventEditor.responseActions.tentative"),
      sendResponse: true,
    },
    {
      action: "accept",
      label: t("eventEditor.responseActions.acceptWithoutResponse"),
      sendResponse: false,
    },
    {
      action: "decline",
      label: t("eventEditor.responseActions.refuseWithoutResponse"),
      sendResponse: false,
    },
    {
      action: "tentative",
      label: t("eventEditor.responseActions.tentativeWithoutResponse"),
      sendResponse: false,
    },
  ];

  const responseBusy = busy || checkingOverlap;

  const clearOverlapWarning = () => {
    setOverlapConflicts([]);
    setOverlapError(null);
    setPendingResponse(null);
  };

  const dispatchResponse = (request: PendingEventResponse) => {
    if (request.targetEventId) {
      void onRespond(
        request.event,
        request.action,
        request.comment,
        request.sendResponse,
        request.targetEventId,
      );
    } else {
      void onRespond(request.event, request.action, request.comment, request.sendResponse);
    }

    clearOverlapWarning();
    setOpenResponseMenu(null);
  };

  const submitResponse = async (
    action: EventResponseAction,
    shouldSendResponse: boolean,
    comment: string,
    scope?: "single" | "series",
  ) => {
    if (!event) {
      return;
    }

    if (action === "accept" && event.seriesMasterId && !scope) {
      clearOverlapWarning();
      const menu = shouldSendResponse ? "accept" : "silentAccept";
      setOpenResponseMenu((current) => (current === menu ? null : menu));
      return;
    }
    setOpenResponseMenu(null);
    const request = {
      action,
      comment: shouldSendResponse ? comment : "",
      event,
      sendResponse: shouldSendResponse,
      targetEventId: scope === "series" ? (event.seriesMasterId ?? undefined) : undefined,
    };

    if (action !== "accept") {
      dispatchResponse(request);
      return;
    }

    setCheckingOverlap(true);
    setOverlapError(null);
    setOverlapConflicts([]);
    setPendingResponse(null);
    const requestEventIdentity = eventIdentity;
    try {
      const target = scope === "single" ? { ...event, seriesMasterId: null } : event;
      const conflicts = await onFindAcceptConflicts(
        toCalendarOverlapTarget(target, { syncWindow }),
      );
      if (eventIdentityRef.current !== requestEventIdentity) {
        return;
      }

      if (conflicts.length > 0) {
        setPendingResponse(request);
        setOverlapConflicts(conflicts);
        setOpenResponseMenu(null);
        return;
      }

      dispatchResponse(request);
    } catch {
      if (eventIdentityRef.current === requestEventIdentity) {
        setOverlapError(t("overlapWarning.lookupError"));
        setOverlapConflicts([]);
        setPendingResponse(null);
      }
    } finally {
      if (eventIdentityRef.current === requestEventIdentity) {
        setCheckingOverlap(false);
      }
    }
  };

  const submitDelete = () => {
    if (!event?.seriesMasterId) {
      return;
    }

    void onDelete(event, event.seriesMasterId);
    clearOverlapWarning();
    setOpenResponseMenu(null);
  };

  return (
    <div className="attendees-sidebar">
      {displayOrganizer && (
        <div className="attendees-sidebar__section">
          <h4 className="attendees-sidebar__title">{t("eventEditor.organizerRole")}</h4>
          <div className="attendees-sidebar__organizer">
            <div className="attendees-sidebar__organizer-avatar">
              {getInitials(displayOrganizer.name, displayOrganizer.email)}
            </div>
            <div className="attendees-sidebar__organizer-info">
              <span className="attendees-sidebar__organizer-name">
                {displayOrganizer.name || displayOrganizer.email}
              </span>
              {event?.lastModifiedDateTime && (
                <span className="attendees-sidebar__organizer-meta">
                  {t("eventEditor.invitationSent", { date: formatSentTime(event) })}
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      {showResponseActions && (
        <div className="attendees-sidebar__section">
          <h4 className="attendees-sidebar__title">{t("eventEditor.optionalResponses")}</h4>
          <div className="attendees-sidebar__responses" ref={responseActionsRef}>
            {event?.responseStatus?.response && (
              <span className="attendees-sidebar__response-meta">
                {t("eventEditor.yourResponse", {
                  response: getResponseStatusLabel(t, event.responseStatus.response),
                })}
              </span>
            )}
            <div className="attendees-sidebar__response-actions">
              <button
                aria-expanded={isRecurringAttendeeEvent ? choosingAcceptScope : undefined}
                className={`attendees-sidebar__response-button attendees-sidebar__response-button--accept ${choosingAcceptScope ? "attendees-sidebar__response-button--open" : ""}`}
                disabled={responseBusy}
                onClick={() => {
                  void submitResponse("accept", true, "");
                }}
                type="button"
              >
                <CheckIcon />
                <span>{t("eventEditor.responseActions.accept")}</span>
                {isRecurringAttendeeEvent && (
                  <ChevronDownIcon
                    className={`attendees-sidebar__response-arrow ${choosingAcceptScope ? "expanded" : ""}`}
                  />
                )}
              </button>
              <button
                aria-expanded={
                  isRecurringAttendeeEvent ? openResponseMenu === "decline" : undefined
                }
                className={`attendees-sidebar__response-button attendees-sidebar__response-button--refuse ${openResponseMenu === "decline" ? "attendees-sidebar__response-button--open" : ""}`}
                disabled={responseBusy}
                onClick={() => {
                  if (!isRecurringAttendeeEvent) {
                    void submitResponse("decline", true, "");
                    return;
                  }

                  setOpenResponseMenu((current) => (current === "decline" ? null : "decline"));
                }}
                type="button"
              >
                <CloseIcon />
                <span>{t("eventEditor.responseActions.decline")}</span>
                {isRecurringAttendeeEvent && (
                  <ChevronDownIcon
                    className={`attendees-sidebar__response-arrow ${openResponseMenu === "decline" ? "expanded" : ""}`}
                  />
                )}
              </button>
              <button
                aria-expanded={openResponseMenu === "other"}
                className={`attendees-sidebar__response-button attendees-sidebar__response-button--other ${openResponseMenu === "other" ? "attendees-sidebar__response-button--open" : ""}`}
                disabled={responseBusy}
                onClick={() =>
                  setOpenResponseMenu((current) => (current === "other" ? null : "other"))
                }
                type="button"
              >
                <span>{t("eventEditor.responseActions.other")}</span>
                <ChevronDownIcon
                  className={`attendees-sidebar__response-arrow ${openResponseMenu === "other" ? "expanded" : ""}`}
                />
              </button>
            </div>
            {choosingAcceptScope && (
              <div className="attendees-sidebar__response-popup">
                <div className="attendees-sidebar__response-popup-actions">
                  {openResponseMenu === "silentAccept" && (
                    <span>{t("eventEditor.responseActions.acceptWithoutResponse")}</span>
                  )}
                  <AcceptScopeButtons
                    className="attendees-sidebar__response-popup-button"
                    disabled={responseBusy}
                    onSelect={(scope) =>
                      void submitResponse("accept", openResponseMenu === "accept", "", scope)
                    }
                  />
                </div>
              </div>
            )}
            {openResponseMenu === "decline" && (
              <div className="attendees-sidebar__response-popup">
                <div className="attendees-sidebar__response-popup-actions">
                  <button
                    className="attendees-sidebar__response-popup-button"
                    disabled={responseBusy}
                    onClick={() => {
                      void submitResponse("decline", true, "");
                    }}
                    type="button"
                  >
                    {t("eventEditor.responseActions.declineCurrent")}
                  </button>
                  <button
                    className="attendees-sidebar__response-popup-button"
                    disabled={responseBusy}
                    onClick={submitDelete}
                    type="button"
                  >
                    {t("eventEditor.responseActions.deleteCurrentAndFuture")}
                  </button>
                </div>
              </div>
            )}
            {openResponseMenu === "other" && (
              <div className="attendees-sidebar__response-popup">
                <label className="field field--full attendees-sidebar__response-comment">
                  <span>{t("eventEditor.comment")}</span>
                  <textarea
                    spellCheck
                    onChange={(eventValue) => onResponseCommentChange(eventValue.target.value)}
                    rows={4}
                    value={form.responseComment}
                  />
                </label>
                <div className="attendees-sidebar__response-popup-actions">
                  {advancedResponseOptions.map((option) => (
                    <button
                      key={`${option.action}-${option.sendResponse ? "send" : "silent"}`}
                      className="attendees-sidebar__response-popup-button"
                      disabled={responseBusy}
                      onClick={() =>
                        void submitResponse(
                          option.action,
                          option.sendResponse,
                          form.responseComment,
                        )
                      }
                      type="button"
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {overlapError && <div className="banner banner--error">{overlapError}</div>}
            {pendingResponse && overlapConflicts.length > 0 && (
              <OverlapWarning
                busy={responseBusy}
                conflicts={overlapConflicts}
                onCancel={clearOverlapWarning}
                onConfirm={() => dispatchResponse(pendingResponse)}
                timeFormat={timeFormat}
              />
            )}
          </div>
        </div>
      )}

      <div className="attendees-sidebar__section">
        <h4 className="attendees-sidebar__title">
          {t("eventEditor.tabs.attendees")}
          {attendees.length > 0 && <span className="attendee-count-badge">{attendees.length}</span>}
        </h4>

        {attendees.length === 0 ? (
          <div className="attendees-sidebar__empty">{t("eventEditor.noAttendees")}</div>
        ) : (
          <div className="attendees-sidebar__groups">
            {Object.entries(groupedAttendees).map(([group, groupAttendees]) => {
              if (groupAttendees.length === 0) {
                return null;
              }

              return (
                <div key={group} className="attendees-sidebar__group">
                  <div
                    className="attendees-sidebar__group-header"
                    onClick={() => toggleGroup(group)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        toggleGroup(group);
                      }
                    }}
                  >
                    <span
                      className={`attendees-sidebar__group-arrow ${expandedGroups[group] ? "expanded" : ""}`}
                    >
                      ▶
                    </span>
                    <span className="attendees-sidebar__group-title">
                      {getGroupLabel(group, groupAttendees.length)}
                    </span>
                    <span className="attendees-sidebar__group-count">{groupAttendees.length}</span>
                  </div>

                  {expandedGroups[group] && (
                    <div className="attendees-sidebar__group-list">
                      {groupAttendees.map((attendee, index) => (
                        <div
                          key={`${attendee.email ?? "attendee"}-${index}`}
                          className="attendees-sidebar__attendee"
                        >
                          {attendee.email ? (
                            <ContactAvatar
                              className={`attendees-sidebar__attendee-avatar ${getAttendeeAvatarClass(getEffectiveAttendeeResponse(attendee))}`}
                              contact={{ email: attendee.email, name: attendee.name }}
                              fallbackInitials={getInitials(attendee.name, attendee.email)}
                              homeAccountId={homeAccountId}
                            />
                          ) : (
                            <div
                              className={`attendees-sidebar__attendee-avatar ${getAttendeeAvatarClass(getEffectiveAttendeeResponse(attendee))}`}
                            >
                              {getInitials(attendee.name, attendee.email)}
                            </div>
                          )}
                          <div className="attendees-sidebar__attendee-info">
                            <span className="attendees-sidebar__attendee-name">
                              {attendee.name || attendee.email}
                            </span>
                            <span className="attendees-sidebar__attendee-type">
                              {attendee.type === "required"
                                ? t("eventEditor.attendeeTypeRequired")
                                : t("eventEditor.attendeeTypeOptional")}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function NotesSection({
  disabled,
  form,
  onChange,
}: {
  disabled: boolean;
  form: EditorFormState;
  onChange: React.Dispatch<React.SetStateAction<EditorFormState | null>>;
}) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const showFormattedPreview = form.bodyContentType === "html";

  return (
    <div className="dialog-grid dialog-grid--single notes-composer">
      <label className="field field--full">
        <div className="notes-textarea-wrapper">
          {showFormattedPreview ? (
            <div className="notes-html-view" role="document">
              <SafeHtmlBody html={form.body} />
            </div>
          ) : (
            <textarea
              spellCheck
              disabled={disabled}
              onChange={(eventValue) =>
                updateForm(onChange, {
                  body: eventValue.target.value,
                  bodyContentType: "text",
                })
              }
              ref={textareaRef}
              rows={8}
              value={form.body}
            />
          )}
        </div>
      </label>
    </div>
  );
}

function AttachmentIcon() {
  return (
    <svg className="attachment-icon" fill="none" viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M7 12.5 13.9 5.6a4.1 4.1 0 0 1 5.8 5.8l-8.4 8.4a5.8 5.8 0 0 1-8.2-8.2l8.1-8.1"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.8"
      />
      <path
        d="m8.6 14.1 7.5-7.5a1.9 1.9 0 0 1 2.7 2.7l-7.9 7.9a3.3 3.3 0 0 1-4.7-4.7l7.9-7.9"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.8"
      />
    </svg>
  );
}

function UploadIcon() {
  return (
    <svg fill="none" viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M12 16V4m0 0 4 4m-4-4-4 4M5 16v3h14v-3"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.8"
      />
    </svg>
  );
}

function DownloadIcon() {
  return (
    <svg fill="none" viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M12 4v12m0 0 4-4m-4 4-4-4M5 20h14"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.8"
      />
    </svg>
  );
}

function OpenAttachmentIcon() {
  return (
    <svg fill="none" viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M14 4h6v6m0-6-9 9M20 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h4"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.8"
      />
    </svg>
  );
}
function CloseIcon() {
  return (
    <svg aria-hidden="true" fill="none" viewBox="0 0 24 24" width="20" height="20">
      <path
        d="M18 6L6 18M6 6l12 12"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2"
      />
    </svg>
  );
}

function SubjectIcon() {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="20"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="2"
      viewBox="0 0 24 24"
      width="20"
    >
      <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
      <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
    </svg>
  );
}

function AttendeesIcon() {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="20"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="2"
      viewBox="0 0 24 24"
      width="20"
    >
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  );
}

function AttendeePillsInput({
  attendees,
  availability,
  disabled,
  homeAccountId,
  inputValue,
  label,
  leadingIcon,
  onCommit,
  onInputChange,
  onSearchContacts,
  onRemove,
  selectedAttendees,
  removeLabel,
}: {
  attendees: EventParticipant[];
  availability?: ReturnType<typeof useAttendeeAvailability>;
  disabled: boolean;
  homeAccountId: null | string;
  inputValue: string;
  label: string;
  leadingIcon?: React.ReactNode;
  onCommit: (value: string) => void;
  onInputChange: (value: string) => void;
  onSearchContacts: (args: SearchContactsArgs) => Promise<ContactSuggestion[]>;
  onRemove: (index: number) => void;
  selectedAttendees: EventParticipant[];
  removeLabel: string;
}) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listboxId = useId();
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [suggestions, setSuggestions] = useState<ContactSuggestion[]>([]);

  useEffect(() => {
    function handleClickOutside(clickEvent: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(clickEvent.target as Node)) {
        setIsOpen(false);
      }
    }

    if (isOpen) {
      document.addEventListener("mousedown", handleClickOutside);
    }

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [isOpen]);

  useEffect(() => {
    if (disabled || !homeAccountId || !isOpen) {
      setIsLoading(false);
      setIsOpen(false);
      setSuggestions([]);
      return;
    }

    const query = inputValue.trim();

    const selectedEmails = new Set(
      selectedAttendees
        .map((attendee) => normalizeAttendeeEmail(attendee.email))
        .filter((email): email is string => Boolean(email)),
    );

    let cancelled = false;
    setIsLoading(true);
    setSuggestions([]);
    const timeoutId = globalThis.setTimeout(
      () => {
        void onSearchContacts({ homeAccountId, limit: null, query })
          .then((results) => {
            if (cancelled) {
              return;
            }

            const filtered = results.filter(
              (contact) => !selectedEmails.has(normalizeAttendeeEmail(contact.email)!),
            );
            setSuggestions(filtered);
            setHighlightedIndex(0);
            setIsLoading(false);
          })
          .catch(() => {
            if (cancelled) {
              return;
            }

            setSuggestions([]);
            setIsOpen(false);
            setIsLoading(false);
          });
      },
      query ? 180 : 0,
    );

    return () => {
      cancelled = true;
      globalThis.clearTimeout(timeoutId);
    };
  }, [disabled, homeAccountId, inputValue, isOpen, onSearchContacts, selectedAttendees]);

  useEffect(() => {
    if (isOpen && !isLoading) {
      containerRef.current
        ?.querySelector('[aria-selected="true"]')
        ?.scrollIntoView?.({ block: "nearest" });
    }
  }, [highlightedIndex, isLoading, isOpen]);

  const commitInputValue = (value: string) => {
    if (!value.trim()) {
      return;
    }

    setHighlightedIndex(0);
    setIsLoading(false);
    setIsOpen(false);
    setSuggestions([]);
    onCommit(value);
  };

  const selectSuggestion = (contact: ContactSuggestion) => {
    commitInputValue(formatAttendeeInputToken(contact));
    inputRef.current?.focus();
  };

  return (
    <div className="attendee-pills-wrapper attendee-field" ref={containerRef}>
      <div
        className={`attendee-pills-container ${disabled ? "attendee-pills-container--disabled" : ""}`}
        onClick={() => {
          if (!disabled) {
            inputRef.current?.focus();
            setIsOpen(true);
          }
        }}
        onKeyDown={(event) => {
          if (event.target === event.currentTarget && !disabled) {
            inputRef.current?.focus();
          }
        }}
        role="group"
      >
        {leadingIcon}
        {attendees.map((attendee, index) => {
          const status = availability
            ? availability.loading
              ? "loading"
              : (availability.items.find(
                  (item) => item.email === normalizeAttendeeEmail(attendee.email),
                )?.status ?? "unknown")
            : null;
          return (
            <span
              className={`attendee-pill${status ? ` attendee-pill--${status}` : ""}`}
              key={`${attendee.email ?? "attendee"}-${index}`}
            >
              <span className="attendee-pill__email">{attendee.email}</span>
              {status && (
                <span
                  className="attendee-pill__availability"
                  title={
                    status === "unknown"
                      ? t("eventEditor.availabilityUnknownHint")
                      : t(`eventEditor.attendeeAvailability.${status}`)
                  }
                >
                  {t(`eventEditor.attendeeAvailability.${status}`)}
                </span>
              )}
              {!disabled && (
                <button
                  aria-label={removeLabel}
                  className="attendee-pill__remove"
                  onClick={(event) => {
                    event.stopPropagation();
                    onRemove(index);
                  }}
                  type="button"
                >
                  <CloseIcon />
                </button>
              )}
            </span>
          );
        })}
        <input
          aria-autocomplete="list"
          aria-controls={isOpen ? listboxId : undefined}
          aria-expanded={isOpen}
          aria-activedescendant={
            isOpen && !isLoading && suggestions.length > 0
              ? `${listboxId}-${highlightedIndex}`
              : undefined
          }
          aria-haspopup="listbox"
          aria-label={label}
          className="attendee-pills-input"
          disabled={disabled}
          onChange={(event) => {
            setIsOpen(true);
            onInputChange(event.target.value);
          }}
          onBlur={() => {
            setIsOpen(false);
          }}
          onFocus={() => {
            setIsOpen(true);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) {
              return;
            }
            if (event.key === "Escape") {
              setIsOpen(false);
              return;
            }

            if (isOpen && suggestions.length > 0) {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                setHighlightedIndex((current) => (current + 1) % suggestions.length);
                return;
              }

              if (event.key === "ArrowUp") {
                event.preventDefault();
                setHighlightedIndex((current) =>
                  current === 0 ? suggestions.length - 1 : current - 1,
                );
                return;
              }

              if (event.key === "Enter" || (event.key === "Tab" && inputValue.trim())) {
                event.preventDefault();
                const selectedSuggestion = suggestions[highlightedIndex];
                if (selectedSuggestion) {
                  selectSuggestion(selectedSuggestion);
                }
                return;
              }
            }

            if (
              (event.key === "Enter" ||
                event.key === "Tab" ||
                event.key === "," ||
                event.key === ";") &&
              inputValue.trim()
            ) {
              event.preventDefault();
              commitInputValue(inputValue);
              return;
            }

            if (event.key === "Backspace" && !inputValue && attendees.length > 0) {
              event.preventDefault();
              onRemove(attendees.length - 1);
            }
          }}
          onPaste={(event) => {
            const pastedText = event.clipboardData.getData("text");
            if (parseAttendeeEntries(pastedText).length === 0) {
              return;
            }

            event.preventDefault();
            commitInputValue(pastedText);
          }}
          placeholder={attendees.length === 0 ? label : ""}
          ref={inputRef}
          role="combobox"
          type="text"
          value={inputValue}
        />
      </div>
      {isOpen && !disabled && homeAccountId && (
        <div
          className="event-toolbar__dropdown attendee-field__dropdown"
          id={listboxId}
          aria-label={label}
          aria-busy={isLoading}
          role="listbox"
        >
          {isLoading && <div className="event-toolbar__dropdown-note">{t("common.loading")}</div>}
          {!isLoading && suggestions.length === 0 && (
            <div className="event-toolbar__dropdown-note">{t("eventEditor.noContacts")}</div>
          )}
          {!isLoading &&
            suggestions.map((contact, index) => {
              const selected = index === highlightedIndex;
              return (
                <button
                  key={contact.email}
                  id={`${listboxId}-${index}`}
                  className={`event-toolbar__dropdown-item attendee-field__suggestion ${selected ? "event-toolbar__dropdown-item--selected" : ""}`}
                  onClick={() => selectSuggestion(contact)}
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => setHighlightedIndex(index)}
                  aria-selected={selected}
                  role="option"
                  tabIndex={-1}
                  type="button"
                >
                  <ContactAvatar contact={contact} homeAccountId={homeAccountId} />
                  <span className="attendee-field__suggestion-details">
                    <span className="attendee-field__suggestion-name">
                      {contact.name ?? contact.email}
                    </span>
                    {contact.name && (
                      <span className="attendee-field__suggestion-email">{contact.email}</span>
                    )}
                  </span>
                </button>
              );
            })}
        </div>
      )}
    </div>
  );
}

function CalendarSelectIcon() {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="20"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="2"
      viewBox="0 0 24 24"
      width="20"
    >
      <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
      <line x1="16" y1="2" x2="16" y2="6" />
      <line x1="8" y1="2" x2="8" y2="6" />
      <line x1="3" y1="10" x2="21" y2="10" />
    </svg>
  );
}

function ClockIcon() {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="20"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="2"
      viewBox="0 0 24 24"
      width="20"
    >
      <circle cx="12" cy="12" r="10" />
      <polyline points="12 6 12 12 16 14" />
    </svg>
  );
}

function ChevronDownIcon({ className = "" }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      height="16"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="2"
      viewBox="0 0 24 24"
      width="16"
    >
      <polyline points="6 9 12 15 18 9" />
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="18"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="2"
      viewBox="0 0 24 24"
      width="18"
    >
      <polyline points="3 6 5 6 21 6" />
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
      <line x1="10" x2="10" y1="11" y2="17" />
      <line x1="14" x2="14" y1="11" y2="17" />
    </svg>
  );
}

function CopyIcon() {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="18"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="2"
      viewBox="0 0 24 24"
      width="18"
    >
      <rect height="14" width="14" x="8" y="8" rx="2" ry="2" />
      <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
    </svg>
  );
}

function ForwardIcon() {
  return <FontAwesomeIcon icon={faPaperPlane} />;
}

function BellIcon() {
  return <FontAwesomeIcon icon={faClock} />;
}

function TagIcon() {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="18"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="2"
      viewBox="0 0 24 24"
      width="18"
    >
      <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />
      <line x1="7" x2="7.01" y1="7" y2="7" />
    </svg>
  );
}

function TagSwatchIcon({ color }: { color: string }) {
  const strokeColor = categoryColorToHex(color);
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="18"
      stroke={strokeColor}
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="2"
      viewBox="0 0 24 24"
      width="18"
    >
      <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />
      <line x1="7" x2="7.01" y1="7" y2="7" />
    </svg>
  );
}

function CheckIcon({ className = "" }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      height="16"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="2"
      viewBox="0 0 24 24"
      width="16"
    >
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

function buildCategoryOptions(
  availableCategories: OutlookCategory[],
  selectedCategories: string[],
): CategoryOption[] {
  const items = new Map<string, CategoryOption>();

  for (const category of availableCategories) {
    const displayName = category.displayName.trim();
    if (!displayName) {
      continue;
    }

    items.set(displayName.toLocaleLowerCase(), {
      color: category.color,
      displayName,
    });
  }

  for (const selected of selectedCategories) {
    const key = selected.toLocaleLowerCase();
    if (!items.has(key)) {
      items.set(key, {
        color: "none",
        displayName: selected,
      });
    }
  }

  return [...items.values()].toSorted((left, right) =>
    left.displayName.localeCompare(right.displayName),
  );
}

function getCategoryTriggerLabel(
  selectedCategories: string[],
  t: (key: string, options?: Record<string, unknown>) => string,
): string {
  if (selectedCategories.length === 0) {
    return t("eventEditor.categories");
  }

  if (selectedCategories.length === 1) {
    return selectedCategories[0];
  }

  return t("eventEditor.categoriesSelected", { count: selectedCategories.length });
}

function categoryColorToHex(color: null | string | undefined): string {
  return getOutlookCategoryColor(color) ?? "var(--ink-tertiary)";
}

function LockIcon() {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="18"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="2"
      viewBox="0 0 24 24"
      width="18"
    >
      <rect height="11" width="18" x="3" y="11" rx="2" ry="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </svg>
  );
}

function ShowAsIcon() {
  return (
    <span className="event-toolbar__icon">
      <FontAwesomeIcon icon={faUser} />
    </span>
  );
}

function TagIconColored({
  selectedCategories,
  categoryOptions,
}: {
  selectedCategories: string[];
  categoryOptions: CategoryOption[];
}) {
  const firstCategory = selectedCategories[0];
  const option = categoryOptions.find(
    (item) => item.displayName.toLocaleLowerCase() === firstCategory?.toLocaleLowerCase(),
  );
  const strokeColor =
    selectedCategories.length > 0 ? categoryColorToHex(option?.color) : "currentColor";

  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="18"
      stroke={strokeColor}
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="2"
      viewBox="0 0 24 24"
      width="18"
    >
      <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />
      <line x1="7" x2="7.01" y1="7" y2="7" />
    </svg>
  );
}

function formatDateRangeSummary(
  startInput: string,
  endInput: string,
  allDay: boolean,
  timeFormat: UserSettings["timeFormat"],
  t: (key: string, options?: Record<string, unknown>) => string,
): string {
  const startDate = new Date(startInput);
  const endDate = new Date(endInput);

  if (Number.isNaN(startDate.getTime())) {
    return "";
  }

  const dateText = formatLocalizedDate(
    startDate,
    {
      weekday: "short",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    },
    timeFormat,
  );

  if (allDay) {
    return `${dateText} (${t("eventEditor.allDay")})`;
  }

  if (Number.isNaN(endDate.getTime())) {
    return dateText;
  }

  const startTimeText = formatLocalizedDate(
    startDate,
    {
      hour: "numeric",
      minute: "2-digit",
    },
    timeFormat,
  );

  const endTimeText = formatLocalizedDate(
    endDate,
    {
      hour: "numeric",
      minute: "2-digit",
    },
    timeFormat,
  );

  return `${dateText} ${startTimeText} - ${endTimeText}`;
}

function CollapsibleSection({
  children,
  defaultOpen = false,
  title,
}: {
  children: React.ReactNode;
  defaultOpen?: boolean;
  title: string;
}) {
  return (
    <details className="editor-collapsible" open={defaultOpen}>
      <summary className="editor-collapsible__summary">{title}</summary>
      <div className="editor-collapsible__content">{children}</div>
    </details>
  );
}

function ResponsesSection({
  busy,
  event,
  form,
  onCancelMeeting,
  onResponseCommentChange,
}: {
  busy: boolean;
  event: CalendarEvent | null;
  form: EditorFormState;
  onCancelMeeting: (event: CalendarEvent, comment: string) => Promise<void>;
  onResponseCommentChange: (value: string) => void;
}) {
  const { t } = useTranslation();
  if (!event) {
    return <div className="banner banner--warning">{t("eventEditor.responsesAfterCreate")}</div>;
  }

  return (
    <div className="dialog-grid dialog-grid--single">
      <div className="event-meta">
        <span>
          {event.isOrganizer
            ? t("eventEditor.organizerWorkflow")
            : t("eventEditor.attendeeWorkflow")}
        </span>
        {event.responseStatus?.response && (
          <span>
            {t("eventEditor.yourResponse", {
              response: getResponseStatusLabel(t, event.responseStatus.response),
            })}
          </span>
        )}
      </div>
      <label className="field field--full">
        <span>{t("eventEditor.comment")}</span>
        <textarea
          spellCheck
          onChange={(eventValue) => onResponseCommentChange(eventValue.target.value)}
          rows={4}
          value={form.responseComment}
        />
      </label>
      {event.attendees.length > 0 ? (
        <button
          className="ghost-button ghost-button--danger"
          disabled={busy}
          onClick={() => {
            void onCancelMeeting(event, form.responseComment);
          }}
          type="button"
        >
          {t("eventEditor.cancelMeeting")}
        </button>
      ) : null}
    </div>
  );
}

function RecurrenceFields({
  disabled,
  form,
  onChange,
}: {
  disabled: boolean;
  form: EditorFormState;
  onChange: React.Dispatch<React.SetStateAction<EditorFormState | null>>;
}) {
  const { t } = useTranslation();
  return (
    <>
      <label className="checkbox-field">
        <input
          checked={form.recurrenceEnabled}
          disabled={disabled}
          onChange={(event) => updateForm(onChange, { recurrenceEnabled: event.target.checked })}
          type="checkbox"
        />
        <span>{t("eventEditor.recurringEvent")}</span>
      </label>
      {form.recurrenceEnabled && (
        <>
          <label className="field">
            <span>{t("eventEditor.recurrencePattern")}</span>
            <select
              disabled={disabled}
              onChange={(event) =>
                updateForm(onChange, {
                  recurrenceType: event.target.value as EditorFormState["recurrenceType"],
                })
              }
              value={form.recurrenceType}
            >
              <option value="daily">{t("eventEditor.recurrenceDaily")}</option>
              <option value="weekly">{t("eventEditor.recurrenceWeekly")}</option>
              <option value="absoluteMonthly">{t("eventEditor.recurrenceMonthly")}</option>
              <option value="absoluteYearly">{t("eventEditor.recurrenceYearly")}</option>
            </select>
          </label>
          <label className="field">
            <span>{t("eventEditor.recurrenceInterval")}</span>
            <input
              disabled={disabled}
              min="1"
              onChange={(event) => updateForm(onChange, { recurrenceInterval: event.target.value })}
              type="number"
              value={form.recurrenceInterval}
            />
          </label>
          <label className="field">
            <span>{t("eventEditor.recurrenceRange")}</span>
            <select
              disabled={disabled}
              onChange={(event) =>
                updateForm(onChange, {
                  recurrenceRangeType: event.target.value as EditorFormState["recurrenceRangeType"],
                })
              }
              value={form.recurrenceRangeType}
            >
              <option value="noEnd">{t("eventEditor.recurrenceNoEnd")}</option>
              <option value="endDate">{t("eventEditor.recurrenceEndDate")}</option>
              <option value="numbered">{t("eventEditor.recurrenceOccurrences")}</option>
            </select>
          </label>
          {form.recurrenceType === "weekly" && (
            <fieldset className="field field--full recurrence-weekdays">
              <span>{t("eventEditor.recurrenceWeekdays")}</span>
              <div className="recurrence-weekdays__options">
                {["monday", "tuesday", "wednesday", "thursday", "friday"].map((day) => (
                  <label className="checkbox-field" key={day}>
                    <input
                      checked={form.recurrenceDaysOfWeek.includes(day)}
                      disabled={disabled}
                      onChange={() => updateRecurrenceDay(onChange, form, day)}
                      type="checkbox"
                    />
                    <span>{day.slice(0, 3)}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          {(form.recurrenceType === "absoluteMonthly" ||
            form.recurrenceType === "absoluteYearly") && (
            <label className="field">
              <span>{t("eventEditor.recurrenceDayOfMonth")}</span>
              <input
                disabled={disabled}
                max="31"
                min="1"
                onChange={(event) =>
                  updateForm(onChange, { recurrenceDayOfMonth: event.target.value })
                }
                type="number"
                value={form.recurrenceDayOfMonth}
              />
            </label>
          )}
          {form.recurrenceRangeType === "endDate" && (
            <div className="field">
              <label htmlFor="event-recurrence-end-date">
                {t("eventEditor.recurrenceEndDate")}
              </label>
              <DatePicker
                id="event-recurrence-end-date"
                label={t("eventEditor.recurrenceEndDate")}
                allowClear
                disabled={disabled}
                onChange={(recurrenceEndDate) => updateForm(onChange, { recurrenceEndDate })}
                value={form.recurrenceEndDate}
              />
            </div>
          )}
          {form.recurrenceRangeType === "numbered" && (
            <label className="field">
              <span>{t("eventEditor.recurrenceOccurrences")}</span>
              <input
                disabled={disabled}
                min="1"
                onChange={(event) =>
                  updateForm(onChange, { recurrenceOccurrences: event.target.value })
                }
                type="number"
                value={form.recurrenceOccurrences}
              />
            </label>
          )}
        </>
      )}
    </>
  );
}

function EventMeta({ event }: { event: CalendarEvent | null }) {
  const { t } = useTranslation();
  if (!event) {
    return null;
  }

  const attendeeCount =
    event.attendees.length > 0
      ? t("eventEditor.attendeeCount_other", { count: event.attendees.length })
      : null;

  return (
    <div className="event-meta">
      <span>{formatHeaderDate(event.start)}</span>
      <span>
        {event.isOrganizer ? t("eventEditor.organizerRole") : t("eventEditor.attendeeRole")}
      </span>
      {event.organizer?.email && <span>{event.organizer.email}</span>}
      {attendeeCount ? <span>{attendeeCount}</span> : null}
    </div>
  );
}

function buildFormState(state: EventEditorDialogProps["state"]): EditorFormState | null {
  if (!state) {
    return null;
  }

  const event = state.mode === "edit" ? state.event : null;
  const draft = state.mode === "create" ? state.draft : null;
  const attendees = event?.attendees ?? draft?.attendees ?? [];
  const recurrence = event?.recurrence ?? draft?.recurrence ?? null;
  const createAllDay = state.mode === "create" ? state.allDay : (event?.isAllDay ?? false);

  return {
    allDay: createAllDay,
    allowNewTimeProposals: event?.allowNewTimeProposals ?? draft?.allowNewTimeProposals ?? true,
    attendees,
    body: event?.body ?? draft?.body ?? "",
    bodyContentType: event?.bodyContentType ?? draft?.bodyContentType ?? "text",
    calendarId: state.mode === "create" ? state.calendarId : event!.calendarId,
    categories: event?.categories ?? draft?.categories ?? [],
    endInput: buildEndInput(state),
    isOnlineMeeting: event?.isOnlineMeeting ?? draft?.isOnlineMeeting ?? false,
    isReminderOn: event?.isReminderOn ?? draft?.isReminderOn ?? true,
    location: event?.location ?? draft?.location ?? "",
    isPhysicalLocation: event?.isPhysicalLocation ?? draft?.isPhysicalLocation ?? false,
    locationCoordinates: event?.locationCoordinates ?? draft?.locationCoordinates ?? null,
    optionalAttendeesInput: "",
    recurrenceDayOfMonth: recurrence?.pattern.dayOfMonth?.toString() ?? "",
    recurrenceDaysOfWeek: recurrence?.pattern.daysOfWeek ?? [],
    recurrenceEnabled: Boolean(recurrence),
    recurrenceEndDate: recurrence?.range.endDate ?? "",
    recurrenceInterval: recurrence?.pattern.interval?.toString() ?? "1",
    recurrenceOccurrences: recurrence?.range.numberOfOccurrences?.toString() ?? "10",
    recurrenceRangeType: recurrence?.range.type ?? "noEnd",
    recurrenceType: recurrence?.pattern.type ?? "weekly",
    reminderMinutesBeforeStart: (
      event?.reminderMinutesBeforeStart ??
      draft?.reminderMinutesBeforeStart ??
      15
    ).toString(),
    requiredAttendeesInput: "",
    responseComment: "",
    responseRequested: event?.responseRequested ?? draft?.responseRequested ?? true,
    sensitivity: event?.sensitivity ?? draft?.sensitivity ?? "normal",
    showAs: event?.showAs ?? draft?.showAs ?? "busy",
    startInput: toDateTimeInputValue(
      state.mode === "create" ? state.start : event!.start,
      createAllDay,
    ),
    subject: event?.subject ?? draft?.subject ?? "",
  };
}

function buildEndInput(state: EventEditorDialogProps["state"]): string {
  if (!state) {
    return "";
  }

  if (state.mode === "create") {
    if (state.allDay) {
      return toDateTimeInputValue(addDays(state.end, -1), true);
    }

    return toDateTimeInputValue(state.end, false);
  }

  if (state.event.isAllDay) {
    return toDateTimeInputValue(addDays(state.event.end, -1), true);
  }

  return toDateTimeInputValue(state.event.end, false);
}

function buildEventTimeRange(form: EditorFormState): { start: string; end: string } {
  const start = fromDateTimeInputValue(form.startInput, form.allDay);
  let end = fromDateTimeInputValue(form.endInput, false);
  if (form.allDay) {
    end = addDays(fromDateTimeInputValue(form.endInput, true), 1);
  }
  return { start, end };
}

function buildAvailabilityArgs(
  form: EditorFormState,
  organizerEmail?: string,
  assistantDate: string | null = null,
  assistantView: SchedulingView = "day",
): AttendeeAvailabilityArgs | null {
  try {
    const range = buildEventTimeRange(form);
    const day = getPlannerDay(form.startInput);
    const window = getSchedulingWindow(
      assistantDate ?? form.startInput.slice(0, 10),
      assistantDate ? assistantView : "day",
      { start: Date.parse(range.start), end: Date.parse(range.end) },
    );
    let start = Math.min(day.start.getTime(), window.start);
    let end = Math.max(day.end.getTime(), window.end, Date.parse(range.end));
    if (end - start >= MAX_AVAILABILITY_RANGE_MS) {
      start = window.start;
      end = window.end;
    }
    const parsed = attendeeAvailabilityArgsSchema.safeParse({
      calendarId: form.calendarId,
      emails: [
        ...new Set(
          [...form.attendees.map((attendee) => attendee.email), organizerEmail]
            .map((email) => {
              const parsed = attendeeEmailSchema.safeParse(email);
              return parsed.success ? parsed.data : null;
            })
            .filter((email): email is string => Boolean(email)),
        ),
      ].toSorted(),
      start: new Date(start).toISOString(),
      end: new Date(end).toISOString(),
      includeSchedule: true,
    });
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function buildDraft(form: EditorFormState, event: CalendarEvent | null): EventDraft {
  const { start, end } = buildEventTimeRange(form);

  const attendeesWithPendingRequired = mergeAttendeesWithInput(
    form.attendees,
    form.requiredAttendeesInput,
    "required",
  );
  const attendees = mergeAttendeesWithInput(
    attendeesWithPendingRequired,
    form.optionalAttendeesInput,
    "optional",
  );

  return {
    attachmentIdsToRemove: [],
    attachmentsToAdd: [],
    attendees,
    allowNewTimeProposals: form.allowNewTimeProposals,
    body: form.body.trim() || null,
    bodyContentType: form.bodyContentType,
    calendarId: form.calendarId,
    categories: form.categories,
    end,
    etag: event?.etag ?? null,
    id: resolveEventId(event, form),
    isAllDay: form.allDay,
    isOnlineMeeting: form.isOnlineMeeting,
    isReminderOn: form.isReminderOn,
    location: form.location.trim() || null,
    isPhysicalLocation: form.isPhysicalLocation,
    locationCoordinates: form.isPhysicalLocation ? form.locationCoordinates : null,
    recurrence: buildRecurrence(form, start),
    recurrenceEditScope: "single",
    reminderMinutesBeforeStart: form.isReminderOn
      ? (() => {
          const reminderMinutes = Number.parseInt(form.reminderMinutesBeforeStart, 10);
          return Number.isNaN(reminderMinutes) ? 15 : reminderMinutes;
        })()
      : null,
    responseRequested: form.responseRequested,
    sensitivity: form.sensitivity,
    showAs: form.showAs,
    start,
    subject: form.subject.trim(),
    timeZone: event?.timeZone ?? (new Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"),
    webLink: event?.webLink ?? null,
  };
}

function buildRecurrence(form: EditorFormState, startIso: string): EventDraft["recurrence"] {
  if (!form.recurrenceEnabled) {
    return null;
  }

  return {
    pattern: {
      dayOfMonth: form.recurrenceDayOfMonth ? Number.parseInt(form.recurrenceDayOfMonth, 10) : null,
      daysOfWeek: form.recurrenceDaysOfWeek as Recurrence["pattern"]["daysOfWeek"],
      firstDayOfWeek: "monday",
      index: null,
      interval: Number.parseInt(form.recurrenceInterval, 10) || 1,
      month: form.recurrenceType === "absoluteYearly" ? new Date(startIso).getUTCMonth() + 1 : null,
      type: form.recurrenceType,
    },
    range: {
      endDate: form.recurrenceRangeType === "endDate" ? form.recurrenceEndDate || null : null,
      numberOfOccurrences:
        form.recurrenceRangeType === "numbered"
          ? Number.parseInt(form.recurrenceOccurrences, 10) || 10
          : null,
      recurrenceTimeZone: null,
      startDate: startIso.slice(0, 10),
      type: form.recurrenceRangeType,
    },
  };
}

function resolveEventId(event: CalendarEvent | null, form: EditorFormState): string | undefined {
  if (!event) {
    return undefined;
  }

  if (event.recurrence && event.seriesMasterId && form.recurrenceEnabled) {
    return event.id;
  }

  return event.id;
}

function getAttendeesByType(
  attendees: EventParticipant[],
  type: "optional" | "required",
): EventParticipant[] {
  return attendees.filter((attendee) => attendee.type === type);
}

function createAttendee(
  entry: { email: string; name: null | string },
  type: "optional" | "required",
): EventParticipant {
  return {
    email: entry.email,
    name: entry.name,
    response: null,
    status: null,
    type,
  };
}

function replaceAttendeesByType(
  attendees: EventParticipant[],
  type: "optional" | "required",
  nextTypeAttendees: EventParticipant[],
): EventParticipant[] {
  const resourceAttendees = attendees.filter((attendee) => attendee.type === "resource");
  const requiredAttendees =
    type === "required" ? nextTypeAttendees : getAttendeesByType(attendees, "required");
  const optionalAttendees =
    type === "optional" ? nextTypeAttendees : getAttendeesByType(attendees, "optional");

  return [...resourceAttendees, ...requiredAttendees, ...optionalAttendees];
}

function mergeAttendeesWithInput(
  attendees: EventParticipant[],
  inputValue: string,
  type: "optional" | "required",
): EventParticipant[] {
  const entries = parseAttendeeEntries(inputValue);
  if (entries.length === 0) {
    return attendees;
  }

  const resourceAttendees = attendees.filter((attendee) => attendee.type === "resource");
  let requiredAttendees = getAttendeesByType(attendees, "required");
  let optionalAttendees = getAttendeesByType(attendees, "optional");

  for (const entry of entries) {
    const normalizedEmail = normalizeAttendeeEmail(entry.email);
    if (!normalizedEmail) {
      continue;
    }

    if (
      resourceAttendees.some(
        (attendee) => normalizeAttendeeEmail(attendee.email) === normalizedEmail,
      )
    ) {
      continue;
    }

    if (type === "required") {
      const existingRequiredIndex = requiredAttendees.findIndex(
        (attendee) => normalizeAttendeeEmail(attendee.email) === normalizedEmail,
      );
      if (existingRequiredIndex !== -1) {
        requiredAttendees = requiredAttendees.map((attendee, attendeeIndex) =>
          attendeeIndex === existingRequiredIndex
            ? {
                ...attendee,
                email: entry.email,
                name: entry.name ?? attendee.name ?? null,
              }
            : attendee,
        );
        continue;
      }

      const optionalIndex = optionalAttendees.findIndex(
        (attendee) => normalizeAttendeeEmail(attendee.email) === normalizedEmail,
      );
      if (optionalIndex !== -1) {
        const [existingOptional] = optionalAttendees.splice(optionalIndex, 1);
        requiredAttendees = [
          ...requiredAttendees,
          {
            ...existingOptional!,
            email: entry.email,
            name: entry.name ?? existingOptional!.name ?? null,
            type: "required",
          },
        ];
        continue;
      }

      requiredAttendees = [...requiredAttendees, createAttendee(entry, "required")];
      continue;
    }

    const existingRequiredIndex = requiredAttendees.findIndex(
      (attendee) => normalizeAttendeeEmail(attendee.email) === normalizedEmail,
    );
    if (existingRequiredIndex !== -1) {
      requiredAttendees = requiredAttendees.map((attendee, attendeeIndex) =>
        attendeeIndex === existingRequiredIndex
          ? {
              ...attendee,
              email: entry.email,
              name: entry.name ?? attendee.name ?? null,
            }
          : attendee,
      );
      continue;
    }

    const existingOptionalIndex = optionalAttendees.findIndex(
      (attendee) => normalizeAttendeeEmail(attendee.email) === normalizedEmail,
    );
    if (existingOptionalIndex !== -1) {
      optionalAttendees = optionalAttendees.map((attendee, attendeeIndex) =>
        attendeeIndex === existingOptionalIndex
          ? {
              ...attendee,
              email: entry.email,
              name: entry.name ?? attendee.name ?? null,
            }
          : attendee,
      );
      continue;
    }

    optionalAttendees = [...optionalAttendees, createAttendee(entry, "optional")];
  }

  return [...resourceAttendees, ...requiredAttendees, ...optionalAttendees];
}

function mergePlanningAttendees(
  attendees: EventParticipant[],
  inputs: { required: string; optional: string; resource: string },
) {
  let next = mergeAttendeesWithInput(
    mergeAttendeesWithInput(attendees, inputs.required, "required"),
    inputs.optional,
    "optional",
  );
  for (const entry of parseAttendeeEntries(inputs.resource)) {
    if (
      !next.some(
        (person) => normalizeAttendeeEmail(person.email) === normalizeAttendeeEmail(entry.email),
      )
    ) {
      next = [...next, { ...entry, type: "resource" as const, response: null, status: null }];
    }
  }
  return next;
}

function commitAttendeeInput(
  setForm: React.Dispatch<React.SetStateAction<EditorFormState | null>>,
  value: string,
  type: "optional" | "required",
): void {
  setForm((current) => {
    if (!current) {
      return current;
    }

    return {
      ...current,
      attendees: mergeAttendeesWithInput(current.attendees, value, type),
      optionalAttendeesInput: type === "optional" ? "" : current.optionalAttendeesInput,
      requiredAttendeesInput: type === "required" ? "" : current.requiredAttendeesInput,
    };
  });
}

function parseAttendeeEntries(value: string): { email: string; name: null | string }[] {
  const uniqueEmails = new Map<string, { email: string; name: null | string }>();
  for (const token of splitAttendeeInputTokens(value)) {
    const attendee = parseAttendeeToken(token.text);
    if (!attendee) {
      continue;
    }

    const normalizedEmail = normalizeAttendeeEmail(attendee.email);
    if (!normalizedEmail || uniqueEmails.has(normalizedEmail)) {
      continue;
    }

    uniqueEmails.set(normalizedEmail, attendee);
  }

  return [...uniqueEmails.values()];
}

function parseAttendeeToken(value: string): { email: string; name: null | string } | null {
  const trimmedValue = value.trim();
  if (!trimmedValue) {
    return null;
  }

  if (trimmedValue.endsWith(">")) {
    const openIndex = trimmedValue.lastIndexOf("<");
    if (openIndex !== -1) {
      const email = trimmedValue.slice(openIndex + 1, -1).trim();
      if (email) {
        return {
          email,
          name: parseAttendeeName(trimmedValue.slice(0, openIndex)),
        };
      }
    }
  }

  return {
    email: trimmedValue,
    name: null,
  };
}

function parseAttendeeName(value: string): null | string {
  const trimmedValue = value.trim();
  if (!trimmedValue) {
    return null;
  }

  if (trimmedValue.startsWith('"') && trimmedValue.endsWith('"') && trimmedValue.length >= 2) {
    const unescapedValue = trimmedValue
      .slice(1, -1)
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, "\\")
      .trim();
    return unescapedValue || null;
  }

  return trimmedValue;
}

function splitAttendeeInputTokens(value: string): { end: number; start: number; text: string }[] {
  const tokens: { end: number; start: number; text: string }[] = [];
  let tokenStart = 0;
  let inAngleBrackets = false;
  let inQuotes = false;

  for (let index = 0; index < value.length; index += 1) {
    const character = value[index];
    if (character === '"' && !inAngleBrackets && !isEscapedAttendeeCharacter(value, index)) {
      inQuotes = !inQuotes;
      continue;
    }

    if (!inQuotes && character === "<") {
      inAngleBrackets = true;
      continue;
    }

    if (!inQuotes && character === ">") {
      inAngleBrackets = false;
      continue;
    }

    if (!inQuotes && !inAngleBrackets && isAttendeeSeparator(character)) {
      tokens.push({ end: index, start: tokenStart, text: value.slice(tokenStart, index) });
      tokenStart = index + 1;
    }
  }

  tokens.push({ end: value.length, start: tokenStart, text: value.slice(tokenStart) });
  return tokens;
}

function formatAttendeeInputToken(value: { email: string | null; name: null | string }): string {
  const email = value.email?.trim();
  if (!email) {
    return "";
  }

  const name = value.name?.trim();
  if (!name) {
    return email;
  }

  return `${formatAttendeeName(name)} <${email}>`;
}

function formatAttendeeName(value: string): string {
  if (!/[",;<>\n]/.test(value)) {
    return value;
  }

  return `"${value.replaceAll("\\", String.raw`\\`).replaceAll('"', String.raw`\"`)}"`;
}

function isAttendeeSeparator(value: string): boolean {
  return value === "," || value === ";" || value === "\n";
}

function isEscapedAttendeeCharacter(value: string, index: number): boolean {
  let slashCount = 0;
  for (let cursor = index - 1; cursor >= 0 && value[cursor] === "\\"; cursor -= 1) {
    slashCount += 1;
  }

  return slashCount % 2 === 1;
}

function normalizeAttendeeEmail(value: null | string | undefined): null | string {
  const normalized = value?.trim().toLowerCase();
  return normalized || null;
}

function toggleAllDayForm(form: EditorFormState, nextAllDay: boolean): Partial<EditorFormState> {
  if (nextAllDay) {
    return {
      allDay: true,
      endInput: toDateTimeInputValue(fromDateTimeInputValue(form.endInput, false), true),
      startInput: toDateTimeInputValue(fromDateTimeInputValue(form.startInput, false), true),
    };
  }

  const now = new Date();
  const currentDate = form.startInput.slice(0, 10);
  const currentHour = `${now.getHours().toString().padStart(2, "0")}:${now.getMinutes().toString().padStart(2, "0")}`;
  const nextHour = `${((now.getHours() + 1) % 24).toString().padStart(2, "0")}:${now.getMinutes().toString().padStart(2, "0")}`;

  return {
    allDay: false,
    endInput: `${currentDate}T${nextHour}`,
    startInput: `${currentDate}T${currentHour}`,
  };
}

function updateAttendee(
  attendees: EventParticipant[],
  index: number,
  patch: Partial<EventParticipant>,
): EventParticipant[] {
  return attendees.map((attendee, attendeeIndex) =>
    attendeeIndex === index ? { ...attendee, ...patch } : attendee,
  );
}

function updateForm(
  setForm: React.Dispatch<React.SetStateAction<EditorFormState | null>>,
  patch: Partial<EditorFormState>,
): void {
  setForm((current) => (current ? { ...current, ...patch } : current));
}

function updateRecurrenceDay(
  setForm: React.Dispatch<React.SetStateAction<EditorFormState | null>>,
  form: EditorFormState,
  day: string,
): void {
  const nextDays = form.recurrenceDaysOfWeek.includes(day)
    ? form.recurrenceDaysOfWeek.filter((currentDay) => currentDay !== day)
    : [...form.recurrenceDaysOfWeek, day];
  updateForm(setForm, { recurrenceDaysOfWeek: nextDays });
}

function addDays(value: string, days: number): string {
  const date = new Date(value);
  date.setDate(date.getDate() + days);
  return date.toISOString();
}

function toAttachmentErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }

  return fallback;
}

function formatAttachmentSize(size: number): string {
  if (size < 1024) {
    return `${size} B`;
  }

  if (size < 1024 * 1024) {
    return `${Math.round((size / 1024) * 10) / 10} KB`;
  }

  return `${Math.round((size / (1024 * 1024)) * 10) / 10} MB`;
}

function getResponseStatusLabel(
  t: ReturnType<typeof useTranslation>["t"],
  response: null | string | undefined,
): string {
  const normalizedResponse = normalizeResponseValue(response);
  if (normalizedResponse === "accepted") {
    return t("eventEditor.responseAccepted");
  }

  if (normalizedResponse === "declined") {
    return t("eventEditor.responseDeclined");
  }

  if (normalizedResponse === "tentative") {
    return t("eventEditor.responseTentative");
  }

  return t("eventEditor.responseUnknown");
}

function normalizeResponseValue(response: null | string | undefined): null | string {
  const normalized = response?.trim().toLowerCase();
  if (!normalized) {
    return null;
  }

  if (normalized === "accepted" || normalized === "declined" || normalized === "tentative") {
    return normalized;
  }

  if (normalized === "tentativelyaccepted") {
    return "tentative";
  }

  if (normalized === "none" || normalized === "notresponded" || normalized === "organizer") {
    return "none";
  }

  return normalized;
}

function getEffectiveAttendeeResponse(attendee: EventParticipant): null | string {
  return normalizeResponseValue(attendee.status?.response ?? attendee.response);
}

function extractUrls(value: string): string[] {
  const matches = value.match(/(?:https?:\/\/|www\.)[^\s<>'"`]+/gi) ?? [];
  const unique: string[] = [];
  for (const match of matches) {
    const cleaned = match.replace(/[),.;!?]+$/, "");
    if (cleaned && !unique.includes(cleaned)) {
      unique.push(cleaned);
    }
  }
  return unique;
}

function convertHtmlBodyToPlainText(value: string): string {
  return decodeHtmlEntities(
    value
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/p>/gi, "\n\n")
      .replace(/<\/div>/gi, "\n")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<script[\s\S]*?<\/script[^>]*>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n[ \t]+/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .replace(/[ \t]{2,}/g, " ")
      .trim(),
  );
}

function decodeHtmlEntities(value: string): string {
  if (typeof DOMParser !== "function") {
    return value
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/gi, "'")
      .replace(/&amp;/gi, "&");
  }

  const parsed = new DOMParser().parseFromString(value, "text/html");
  return parsed.documentElement.textContent ?? "";
}

function normalizeUrl(value: string): null | string {
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }

  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    return trimmed;
  }

  return `https://${trimmed}`;
}

function getAttendeeResponseLabel(
  t: ReturnType<typeof useTranslation>["t"],
  attendee: EventParticipant,
): string {
  return getResponseStatusLabel(t, getEffectiveAttendeeResponse(attendee));
}

function getAttendeeResponseClass(attendee: EventParticipant): string {
  const response = getEffectiveAttendeeResponse(attendee);
  if (response === "accepted") {
    return "attendee-row__status--accepted";
  }
  if (response === "declined") {
    return "attendee-row__status--declined";
  }
  return "attendee-row__status--pending";
}

function readFileAsAttachment(file: File): Promise<AttachmentUploadArgs["attachment"]> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Unable to read attachment."));
    reader.onload = () => {
      const { result } = reader;
      if (typeof result !== "string") {
        reject(new Error("Unable to read attachment."));
        return;
      }

      const [, contentBytes = ""] = result.split(",");
      resolve({
        contentBytes,
        contentType: file.type || "application/octet-stream",
        name: file.name,
        size: file.size,
      });
    };
    reader.readAsDataURL(file);
  });
}

export default EventEditorDialog;
