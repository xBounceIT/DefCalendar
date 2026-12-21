import React, { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";

function AcceptScopeButtons({
  className,
  disabled,
  onSelect,
}: {
  className: string;
  disabled: boolean;
  onSelect: (scope: "single" | "series") => void;
}) {
  const { t } = useTranslation();
  const firstOption = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    firstOption.current?.focus();
  }, []);
  return (
    <>
      <button
        className={className}
        disabled={disabled}
        ref={firstOption}
        onClick={() => onSelect("series")}
        type="button"
      >
        {t("eventEditor.responseActions.acceptSeries")}
      </button>
      <button
        className={className}
        disabled={disabled}
        onClick={() => onSelect("single")}
        type="button"
      >
        {t("eventEditor.responseActions.acceptCurrent")}
      </button>
    </>
  );
}

export default AcceptScopeButtons;
