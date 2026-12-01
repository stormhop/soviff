import { useState } from "react";
import { cliAgents } from "../../../entities/provider/model/cli-agents";
import type { Provider } from "../../../entities/provider/model/types";
import { Button } from "../../../shared/ui/Primitives";

export function AddCodingAgent({ busy, onCancel, onAdd }: {
  busy: boolean;
  onCancel: () => void;
  onAdd: (provider: Provider) => void;
}) {
  const [presetId, setPresetId] = useState(cliAgents[0].binary);
  const preset = cliAgents.find((item) => item.binary === presetId);
  const [name, setName] = useState(cliAgents[0].name);
  const [binary, setBinary] = useState(cliAgents[0].binary);
  const [args, setArgs] = useState(cliAgents[0].args.join("\n"));
  function choose(id: string) {
    const next = cliAgents.find((item) => item.binary === id);
    setPresetId(id);
    setName(next?.name ?? "");
    setBinary(next?.binary ?? "");
    setArgs(next?.args.join("\n") ?? "");
  }
  return <div className="set-group">
    <div className="section-heading-row"><h2>Add coding agent</h2><Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button></div>
    <form className="set-list set-list-stack" onSubmit={(event) => {
      event.preventDefault();
      if (!name.trim() || !binary.trim() || busy) return;
      onAdd({
        id: "acp-" + crypto.randomUUID(), kind: "acp", name: name.trim(), binary: binary.trim(),
        args: args.split("\n").filter((line) => line.length > 0), loginArgs: preset?.loginArgs,
        model: "", baseURL: "", keyEnv: "", ready: false,
      });
    }}>
      <label className="provider-add-field"><span>Coding agent</span><select aria-label="Coding agent" className="text-input" value={presetId} onChange={(event) => choose(event.target.value)}>
        {cliAgents.map((item) => <option key={item.binary} value={item.binary}>{item.name}</option>)}
        <option value="custom">Custom ACP agent</option>
      </select></label>
      {preset && <div className="provider-guide"><a href={preset.guide} target="_blank" rel="noreferrer">Installation guide for {preset.name} ↗</a>
        {preset.binary === "pi-acp" && <small>Install Pi and the pi-acp bridge. To sign in, run pi and enter /login.</small>}
      </div>}
      <label className="provider-add-field"><span>Agent name</span><input className="text-input" required value={name} onChange={(event) => setName(event.target.value)} /></label>
      <label className="provider-add-field"><span>Executable</span><input className="text-input mono" required spellCheck={false} value={binary} placeholder="Command or absolute path" onChange={(event) => setBinary(event.target.value)} /></label>
      <label className="provider-add-field"><span>Launch arguments <small>One per line</small></span><textarea className="text-input mono" rows={2} spellCheck={false} value={args} onChange={(event) => setArgs(event.target.value)} /></label>
      <div className="provider-add-actions"><button className="btn primary" type="submit" disabled={busy || !name.trim() || !binary.trim()}>{busy ? "Checking…" : "Add and check"}</button></div>
    </form>
  </div>;
}
