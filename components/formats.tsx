import { formats, type Format } from "@/lib/client";

export function FormatSelector({
  value,
  change,
}: {
  value: Format;
  change: (f: Format) => void;
}) {
  return (
    <div className="segmented" role="group" aria-label="链接格式">
      {formats.map((f) => (
        <button key={f} aria-pressed={f === value} onClick={() => change(f)}>
          {f}
        </button>
      ))}
    </div>
  );
}
