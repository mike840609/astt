import { useId } from "react";

/** A checkbox with its label, and an optional line explaining what it does. */
export function CheckboxField({
  label,
  hint,
  checked,
  onCheckedChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div>
      <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm font-medium md:min-h-8">
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => onCheckedChange(e.target.checked)}
          aria-describedby={hint ? id : undefined}
          className="size-5 shrink-0 accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:size-4"
        />
        {label}
      </label>
      {hint && (
        <p id={id} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );
}
