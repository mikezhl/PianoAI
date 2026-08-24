import { cloneElement, useId, useState } from "react";
import type {
  FocusEventHandler,
  MouseEventHandler,
  PointerEventHandler,
  ReactElement,
  ReactNode,
} from "react";

type ControlHintPlacement =
  | "top"
  | "top-start"
  | "top-end"
  | "bottom"
  | "bottom-start"
  | "bottom-end";
type ControlHintTone = "active" | "neutral" | "muted";

interface HintChildProps {
  children?: ReactNode;
  className?: string;
  title?: string;
  "aria-describedby"?: string;
  onClick?: MouseEventHandler<HTMLElement>;
  onFocus?: FocusEventHandler<HTMLElement>;
  onPointerEnter?: PointerEventHandler<HTMLElement>;
}

interface ControlHintProps {
  title: string;
  description: ReactNode;
  status?: string;
  statusTone?: ControlHintTone;
  placement?: ControlHintPlacement;
  suppressed?: boolean;
  dismissOnActivate?: boolean;
  children: ReactElement<HintChildProps>;
}

export default function ControlHint({
  title,
  description,
  status,
  statusTone = "neutral",
  placement = "bottom",
  suppressed = false,
  dismissOnActivate = false,
  children,
}: ControlHintProps) {
  const hintId = useId();
  const [dismissed, setDismissed] = useState(false);
  const describedBy = [children.props["aria-describedby"], hintId].filter(Boolean).join(" ");
  const hidden = suppressed || dismissed;

  return cloneElement(children, {
    className: [
      children.props.className,
      "control-hint-trigger",
      hidden ? "control-hint-suppressed" : null,
    ].filter(Boolean).join(" "),
    title: undefined,
    "aria-describedby": describedBy,
    onClick: (event) => {
      if (dismissOnActivate) {
        event.currentTarget.classList.add("control-hint-suppressed");
        setDismissed(true);
        event.currentTarget.blur();
      }
      children.props.onClick?.(event);
    },
    onFocus: (event) => {
      setDismissed(false);
      children.props.onFocus?.(event);
    },
    onPointerEnter: (event) => {
      setDismissed(false);
      children.props.onPointerEnter?.(event);
    },
    children: (
      <>
        {children.props.children}
        <span
          id={hintId}
          className="control-hint-popover"
          data-placement={placement}
          role="tooltip"
        >
          <span className="control-hint-heading">
            <span className="control-hint-title">{title}</span>
            {status ? (
              <span className={`control-hint-status ${statusTone}`}>{status}</span>
            ) : null}
          </span>
          <span className="control-hint-description">{description}</span>
        </span>
      </>
    ),
  });
}
