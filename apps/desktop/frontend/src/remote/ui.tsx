import {
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Check, ChevronRight, Search, X } from "lucide-react";
import { msg } from "../shared/i18n/use-translate";

const layers: HTMLElement[] = [];

function updateLayers() {
  const shell = document.querySelector(".shell");
  if (!shell) return;
  const top = layers.at(-1);
  for (const node of shell.children)
    (node as HTMLElement).inert = !!top && node !== top;
}

export function Sheet({
  close,
  children,
  title,
}: {
  close: () => void;
  children: ReactNode;
  title: string;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const dismiss = useRef(close);
  dismiss.current = close;
  useEffect(() => {
    const node = layer.current!;
    const previous = document.activeElement as HTMLElement | null;
    previous?.blur();
    layers.push(node);
    updateLayers();
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || layers.at(-1) !== node) return;
      event.stopPropagation();
      dismiss.current();
    };
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("keydown", key);
      layers.splice(layers.indexOf(node), 1);
      updateLayers();
    };
  }, []);
  return createPortal(
    <div
      className="overlay"
      ref={layer}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <section className="sheet" role="dialog" aria-modal aria-label={title}>
        <div className="sheet-title">
          <h2>{title}</h2>
          <button className="icon" aria-label={msg("Close")} onClick={close}>
            <X size={20} />
          </button>
        </div>
        {children}
      </section>
    </div>,
    document.querySelector(".shell")!,
  );
}

export type Option = { id: string; name: string; detail?: string };

export function OptionList({
  options,
  value,
  change,
  label,
}: {
  options: Option[];
  value: string;
  change: (id: string) => void;
  label: string;
}) {
  const [filter, setFilter] = useState("");
  const q = filter.trim().toLocaleLowerCase();
  const rows = options.filter(
    (option) =>
      !q ||
      (option.name + " " + (option.detail || ""))
        .toLocaleLowerCase()
        .includes(q),
  );
  return (
    <>
      {options.length > 8 && (
        <label className="finder">
          <Search size={17} />
          <input
            type="search"
            autoComplete="off"
            autoCorrect="off"
            placeholder={msg("Search")}
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
          />
        </label>
      )}
      <div role="radiogroup" aria-label={label} className="options">
        {rows.map((option) => (
          <button
            key={option.id}
            type="button"
            role="radio"
            data-option={option.id}
            aria-checked={option.id === value}
            onClick={() => change(option.id)}
          >
            <span>
              <strong>{option.name}</strong>
              {option.detail && <small>{option.detail}</small>}
            </span>
            {option.id === value && <Check size={19} />}
          </button>
        ))}
        {!rows.length && <p className="empty">{msg("No results")}</p>}
      </div>
    </>
  );
}

export function Picker({
  name,
  label,
  value,
  options,
  change,
  disabled,
  className = "field",
}: {
  name: string;
  label: string;
  value: string;
  options: Option[];
  change: (id: string) => void;
  disabled?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const current = options.find((option) => option.id === value);
  return (
    <>
      <button
        type="button"
        className={className}
        data-field={name}
        aria-haspopup="dialog"
        disabled={disabled}
        onClick={() => setOpen(true)}
      >
        <span className="field-label">{label}</span>
        <span className="field-value">{current?.name || value}</span>
        <ChevronRight size={17} />
      </button>
      {open && (
        <Sheet title={label} close={() => setOpen(false)}>
          <OptionList
            label={label}
            options={options}
            value={value}
            change={(id) => {
              setOpen(false);
              change(id);
            }}
          />
        </Sheet>
      )}
    </>
  );
}

export function Growing({
  value,
  field,
  ...props
}: Omit<ComponentProps<"textarea">, "value"> & {
  value: string;
  field?: React.Ref<HTMLTextAreaElement>;
}) {
  return (
    <div className="growing" data-value={value + "\u200b"}>
      <textarea ref={field} rows={1} value={value} {...props} />
    </div>
  );
}

export function keepFocus(event: { preventDefault(): void }) {
  event.preventDefault();
}
