import { cloneElement, useEffect, useId, useRef, useState } from "react";
import type {
  FocusEventHandler,
  KeyboardEventHandler,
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
  onClickCapture?: MouseEventHandler<HTMLElement>;
  onBlur?: FocusEventHandler<HTMLElement>;
  onFocus?: FocusEventHandler<HTMLElement>;
  onKeyDown?: KeyboardEventHandler<HTMLElement>;
  onPointerCancel?: PointerEventHandler<HTMLElement>;
  onPointerDown?: PointerEventHandler<HTMLElement>;
  onPointerEnter?: PointerEventHandler<HTMLElement>;
  onPointerLeave?: PointerEventHandler<HTMLElement>;
  onPointerMove?: PointerEventHandler<HTMLElement>;
  onPointerUp?: PointerEventHandler<HTMLElement>;
}

interface ControlHintProps {
  title: string;
  description?: ReactNode;
  status?: string;
  statusTone?: ControlHintTone;
  placement?: ControlHintPlacement;
  suppressed?: boolean;
  children: ReactElement<HintChildProps>;
}

const HOVER_DELAY_MS = 450;
const LONG_PRESS_DELAY_MS = 550;
const LONG_PRESS_MOVE_TOLERANCE_PX = 10;

interface ActivePointer {
  id: number;
  type: string;
  x: number;
  y: number;
}

export default function ControlHint({
  title,
  description,
  status,
  statusTone = "neutral",
  placement = "bottom",
  suppressed = false,
  children,
}: ControlHintProps) {
  const hintId = useId();
  const [visible, setVisible] = useState(false);
  const openTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const releaseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activePointerRef = useRef<ActivePointer | null>(null);
  const longPressActivatedRef = useRef(false);
  const describedBy = [children.props["aria-describedby"], hintId].filter(Boolean).join(" ");

  const clearOpenTimer = () => {
    if (openTimerRef.current !== null) {
      clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
  };

  const hideHint = () => {
    clearOpenTimer();
    setVisible(false);
  };

  const scheduleOpen = (delay: number, markLongPress = false) => {
    clearOpenTimer();
    openTimerRef.current = setTimeout(() => {
      openTimerRef.current = null;
      if (markLongPress) {
        longPressActivatedRef.current = true;
      }
      setVisible(true);
    }, delay);
  };

  const finishPointerInteraction = () => {
    const longPressActivated = longPressActivatedRef.current;
    activePointerRef.current = null;
    hideHint();

    if (longPressActivated) {
      if (releaseTimerRef.current !== null) {
        clearTimeout(releaseTimerRef.current);
      }
      releaseTimerRef.current = setTimeout(() => {
        longPressActivatedRef.current = false;
        releaseTimerRef.current = null;
      }, 0);
    }
  };

  useEffect(() => {
    if (suppressed) {
      hideHint();
    }
  }, [suppressed]);

  useEffect(() => () => {
    clearOpenTimer();
    if (releaseTimerRef.current !== null) {
      clearTimeout(releaseTimerRef.current);
    }
  }, []);

  return cloneElement(children, {
    className: [
      children.props.className,
      "control-hint-trigger",
      visible && !suppressed ? "control-hint-visible" : null,
    ].filter(Boolean).join(" "),
    title: undefined,
    "aria-describedby": describedBy,
    onClickCapture: (event) => {
      if (longPressActivatedRef.current) {
        event.preventDefault();
        event.stopPropagation();
        longPressActivatedRef.current = false;
        hideHint();
        return;
      }
      children.props.onClickCapture?.(event);
    },
    onClick: (event) => {
      hideHint();
      children.props.onClick?.(event);
    },
    onBlur: (event) => {
      hideHint();
      children.props.onBlur?.(event);
    },
    onFocus: (event) => {
      const focusTarget = event.target;
      if (
        activePointerRef.current === null
        && focusTarget instanceof HTMLElement
        && focusTarget.matches(":focus-visible")
      ) {
        setVisible(true);
      }
      children.props.onFocus?.(event);
    },
    onKeyDown: (event) => {
      if (event.key === "Escape") {
        hideHint();
      }
      children.props.onKeyDown?.(event);
    },
    onPointerCancel: (event) => {
      finishPointerInteraction();
      children.props.onPointerCancel?.(event);
    },
    onPointerDown: (event) => {
      if (releaseTimerRef.current !== null) {
        clearTimeout(releaseTimerRef.current);
        releaseTimerRef.current = null;
      }
      longPressActivatedRef.current = false;
      activePointerRef.current = {
        id: event.pointerId,
        type: event.pointerType,
        x: event.clientX,
        y: event.clientY,
      };
      hideHint();
      if (event.pointerType === "touch" || event.pointerType === "pen") {
        scheduleOpen(LONG_PRESS_DELAY_MS, true);
      }
      children.props.onPointerDown?.(event);
    },
    onPointerEnter: (event) => {
      if (event.pointerType === "mouse") {
        scheduleOpen(HOVER_DELAY_MS);
      }
      children.props.onPointerEnter?.(event);
    },
    onPointerLeave: (event) => {
      activePointerRef.current = null;
      longPressActivatedRef.current = false;
      hideHint();
      children.props.onPointerLeave?.(event);
    },
    onPointerMove: (event) => {
      const activePointer = activePointerRef.current;
      if (activePointer?.id === event.pointerId && activePointer.type !== "mouse") {
        const moved = Math.hypot(event.clientX - activePointer.x, event.clientY - activePointer.y);
        if (moved > LONG_PRESS_MOVE_TOLERANCE_PX) {
          hideHint();
        }
      }
      children.props.onPointerMove?.(event);
    },
    onPointerUp: (event) => {
      finishPointerInteraction();
      children.props.onPointerUp?.(event);
    },
    children: (
      <>
        {children.props.children}
        <span
          id={hintId}
          className={`control-hint-popover ${description ? "" : "compact"}`.trim()}
          data-placement={placement}
          role="tooltip"
        >
          <span className="control-hint-heading">
            <span className="control-hint-title">{title}</span>
            {status ? (
              <span className={`control-hint-status ${statusTone}`}>{status}</span>
            ) : null}
          </span>
          {description ? <span className="control-hint-description">{description}</span> : null}
        </span>
      </>
    ),
  });
}
