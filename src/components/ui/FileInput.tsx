"use client";
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  A FILE PICKER THAT LOOKS LIKE THE REST OF THE PRODUCT
 * ═══════════════════════════════════════════════════════════════════════
 *  9 Oct capture review: the browser's own "Choose File / No file chosen"
 *  control looks different in every browser and reads as unfinished.
 *
 *  ⚠️  ONE CONTROL, ALWAYS THE NATIVE <input type="file">. It is visually
 *      hidden (`sr-only`), never `display:none`, so it is still focusable and
 *      opens the picker from the keyboard, `<label htmlFor>` still names it,
 *      `required` still blocks a submit, a form still submits it, and every
 *      probe that drives it by `id` with Playwright's `setInputFiles` is
 *      unaffected.
 *  ⚠️  THE FOCUS RING IS DRAWN ON THE BUTTON. The input holds the focus but
 *      has no pixels, so `peer-focus-visible` puts the ring where the eye is.
 *  ⚠️  THE NAME BESIDE IT IS READ BACK FROM THE INPUT, after the caller's own
 *      `onChange` has run, so a handler that refuses a file and clears the
 *      input (`e.target.value = ""`) is shown as nothing chosen rather than
 *      as the file it just refused.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { forwardRef, useEffect, useId, useImperativeHandle, useRef, useState } from "react";
import type { ChangeEvent, InputHTMLAttributes } from "react";
import { Upload } from "lucide-react";

type FileInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "className" | "value"> & {
  /** Required: the visible button is a `<label htmlFor>` pointing at it. */
  id: string;
  /** The button's words. */
  buttonLabel?: string;
  /** Shown beside the button until something is chosen. */
  emptyLabel?: string;
  /** Spacing utilities for the row that holds the button and the file name. */
  className?: string;
};

const FileInput = forwardRef<HTMLInputElement, FileInputProps>(function FileInput(
  {
    id,
    buttonLabel = "Choose a file",
    emptyLabel = "No file chosen yet",
    className = "",
    onChange,
    disabled,
    "aria-describedby": describedBy,
    ...rest
  },
  ref,
) {
  const input = useRef<HTMLInputElement>(null);
  useImperativeHandle(ref, () => input.current as HTMLInputElement);
  const statusId = useId();
  const [names, setNames] = useState<string[]>([]);

  // A form reset empties the input; the name beside the button follows it.
  useEffect(() => {
    const form = input.current?.form;
    if (!form) return;
    const onReset = () => setNames([]);
    form.addEventListener("reset", onReset);
    return () => form.removeEventListener("reset", onReset);
  }, []);

  function handleChange(e: ChangeEvent<HTMLInputElement>) {
    onChange?.(e);
    setNames(Array.from(e.currentTarget.files ?? []).map((file) => file.name));
  }

  const chosen = names.length > 0;
  const shown = !chosen ? emptyLabel : names.length === 1 ? names[0] : `${names.length} files chosen`;

  return (
    // `relative`: the hidden input is absolutely positioned, and without a
    // positioned parent focusing it would scroll the page to the top.
    <div className={`relative flex flex-wrap items-center gap-x-3 gap-y-2 ${className}`}>
      <input
        {...rest}
        ref={input}
        id={id}
        type="file"
        className="peer sr-only"
        disabled={disabled}
        aria-describedby={[statusId, describedBy].filter(Boolean).join(" ")}
        onChange={handleChange}
      />
      <label
        htmlFor={id}
        className={
          "btn-ghost cursor-pointer " +
          "peer-focus-visible:[outline:2px_solid_var(--focus)] peer-focus-visible:[outline-offset:2px] " +
          // The 9 Oct solid disabled state, as `.btn:disabled` draws it — a
          // label cannot match `:disabled` itself.
          "peer-disabled:cursor-not-allowed peer-disabled:border-transparent peer-disabled:bg-[#E4E6EF] " +
          "peer-disabled:text-[#6B7090] peer-disabled:shadow-none peer-disabled:hover:translate-y-0"
        }
      >
        <Upload className="h-4 w-4 shrink-0" aria-hidden />
        {buttonLabel}
      </label>
      <span
        id={statusId}
        aria-live="polite"
        className={`min-w-0 break-all text-sm ${chosen ? "font-medium text-foreground" : "text-muted-foreground"}`}
      >
        {shown}
      </span>
    </div>
  );
});

export default FileInput;
