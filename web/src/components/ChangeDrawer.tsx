import { useEffect, useState, type ReactNode } from "react";
import { api, ApiError, type CommandResult } from "../api";
import { useApp, useDebounced } from "../hooks";
import { Drawer, ImpactList, impactSummary, Spinner } from "./ui";

/**
 * A form + live impact preview + save, for any write that has a /preview twin.
 * `body = null` means the form is incomplete.
 */
export function ChangeDrawer({
  title,
  subtitle,
  children,
  path,
  method = "POST",
  body,
  saveLabel,
  onClose,
  onSaved,
  showImpact = true,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  path: string;
  method?: "POST" | "PUT" | "PATCH";
  body: unknown | null;
  saveLabel: string;
  onClose: () => void;
  onSaved?: (r: CommandResult) => void;
  showImpact?: boolean;
}) {
  const { toast, refresh } = useApp();
  const debounced = useDebounced(body, 350);
  const [preview, setPreview] = useState<CommandResult>();
  const [err, setErr] = useState<ApiError>();
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setErr(undefined);
    setPreview(undefined);
    if (!debounced) return;
    api<CommandResult>(`${path}/preview`, { method: "POST", body: debounced }).then(setPreview).catch(setErr);
  }, [JSON.stringify(debounced), path]); // eslint-disable-line react-hooks/exhaustive-deps

  async function save() {
    setSaving(true);
    try {
      const r = await api<CommandResult>(path, { method, body, idempotencyKey: crypto.randomUUID() });
      toast(`${saveLabel} · ${impactSummary(r.affected)}`);
      refresh();
      onSaved?.(r);
      onClose();
    } catch (e) {
      setErr(e as ApiError);
      setSaving(false);
    }
  }

  return (
    <Drawer
      title={title}
      subtitle={subtitle}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={!body || !preview || saving} onClick={save}>
            {saving ? "Saving…" : saveLabel}
          </button>
        </>
      }
    >
      <div className="stack-16">
        {children}
        {err && <div className="alert alert-red">{err.message}</div>}
        {showImpact && body != null && !err && (
          <div className="preview-panel">
            <h4>Impact</h4>
            {!preview ? (
              <Spinner label="Calculating impact…" />
            ) : (
              <>
                {preview.warnings.map((w, i) => (
                  <div key={i} className="alert alert-amber">
                    {w}
                  </div>
                ))}
                <div className="impact-headline">{impactSummary(preview.affected)}</div>
                <ImpactList affected={preview.affected} />
              </>
            )}
          </div>
        )}
      </div>
    </Drawer>
  );
}
