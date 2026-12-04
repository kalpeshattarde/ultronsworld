// Command Composer: the command box at the top of the side panel. It talks to the active village's
// lead agent until you click a robot (in the 3D or 2D village, or its row in the panel), then to that
// robot. Drives the static form in index.html: it only sets textContent, values and attributes.
import { composerReply, composerRequest, PROMPT_MAX } from "./composer-model.mjs";

/**
 * @param {Document} doc
 * @param {{ send: (body: Record<string, any>) => Promise<{ status: number, body: any }>, backToLead: () => void }} hooks
 *   `send` posts the body to /control/prompt; `backToLead` drops the robot selection.
 */
export function createComposer(doc, { send, backToLead }) {
  const $ = (id) => doc.getElementById(id);
  const box = $("sec-command");
  const form = $("cmd-form");
  if (!box || !form) return null;
  const els = {
    village: $("cmd-village"),
    title: $("cmd-title"),
    detail: $("cmd-detail"),
    reset: $("cmd-reset"),
    runLabel: $("cmd-mode-run"),
    steerLabel: $("cmd-mode-steer"),
    runOpts: $("cmd-run-opts"),
    provider: $("cmd-provider"),
    edits: $("cmd-edits"),
    prompt: $("cmd-prompt"),
    hint: $("cmd-hint"),
    count: $("cmd-count"),
    send: $("cmd-send"),
    status: $("cmd-status"),
  };
  const radios = [...form.querySelectorAll('input[name="cmd-mode"]')];
  const steerRadio = radios.find((r) => r.value === "steer");
  /** @type {any} */
  let view = null;
  let targetSig = "";
  let busy = false;

  const mode = () => radios.find((r) => r.checked)?.value ?? "run";
  const setMode = (m) => {
    for (const r of radios) r.checked = r.value === m;
  };
  const setStatus = (text, ok) => {
    els.status.textContent = text;
    els.status.dataset.tone = text ? (ok ? "ok" : "warn") : "";
  };

  /** Labels, hint and button for the current way of sending. */
  function sync() {
    if (!view) return;
    let m = mode();
    if (!view.modes.includes(m)) {
      m = "run";
      setMode(m);
    }
    els.runOpts.hidden = m !== "run";
    els.prompt.placeholder = view.placeholders[m];
    els.hint.textContent = view.notice ?? view.hints[m];
    const len = els.prompt.value.length;
    els.count.textContent = len > PROMPT_MAX * 0.75 ? `${len}/${PROMPT_MAX}` : "";
    els.send.disabled = busy || Boolean(view.notice) || !els.prompt.value.trim();
    els.send.textContent = busy ? "Sending…" : m === "steer" ? "Leave note" : "Send";
  }

  /** Show who the next command goes to (`next` comes from composerView). */
  function render(next) {
    view = next;
    box.hidden = !view;
    if (!view) return;
    const sig = `${view.villageId}|${view.botKey ?? "lead"}`;
    if (sig !== targetSig) {
      // A different robot: start over with a new run, its usual agent and no file edits. (A robot
      // that has just left keeps its key, so your choices and the last answer stay on screen.)
      targetSig = sig;
      setMode("run");
      els.provider.value = view.defaultProvider;
      els.edits.checked = false;
      setStatus("", true);
    }
    els.village.textContent = view.villageName;
    els.title.textContent = view.title;
    els.detail.textContent = view.detail;
    els.reset.hidden = view.kind === "lead";
    els.runLabel.textContent = view.labels.run;
    els.steerLabel.textContent = view.labels.steer;
    const canSteer = view.modes.includes("steer");
    steerRadio.disabled = !canSteer;
    const steerOption = steerRadio.closest("label");
    if (steerOption) steerOption.title = canSteer ? "" : view.hints.steer;
    els.prompt.disabled = !view.ready;
    sync();
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy || !view) return;
    const req = composerRequest(view, {
      mode: mode(),
      provider: els.provider.value,
      edits: els.edits.checked,
      prompt: els.prompt.value,
    });
    if ("error" in req) {
      setStatus(req.error, false);
      return;
    }
    const sentFrom = view;
    busy = true;
    setStatus("", true);
    sync();
    let answer;
    try {
      answer = await send(req.body);
    } catch {
      answer = { status: 0, body: null };
    }
    busy = false;
    const reply = composerReply(answer.status, answer.body, sentFrom);
    setStatus(reply.text, reply.ok);
    if (reply.ok) els.prompt.value = "";
    sync();
  });
  els.prompt.addEventListener("input", sync);
  els.prompt.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      form.requestSubmit();
    }
  });
  for (const r of radios) {
    r.addEventListener("change", () => {
      setStatus("", true);
      sync();
    });
  }
  els.reset.addEventListener("click", () => backToLead());

  return {
    render,
    /** Open the box and put the cursor in it (the inspector's Command button). */
    focus() {
      box.open = true;
      if (!els.prompt.disabled) els.prompt.focus();
      box.scrollIntoView?.({ block: "nearest" });
    },
  };
}
