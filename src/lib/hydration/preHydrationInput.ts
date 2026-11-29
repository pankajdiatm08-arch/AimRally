/**
 * ═══════════════════════════════════════════════════════════════════════
 *  WHAT A PERSON TYPES BEFORE THE PAGE HYDRATES IS NOT LOST
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  Found on iPhone (WebKit), 10–11 Oct 2026: a learner who types before
 *  React has taken over the page loses it. On hydration a CONTROLLED input
 *  (`value={state}`, state starting at "") is reset to "" — the email they
 *  typed vanished from /login — or keeps its text while React's state stays
 *  empty, so a button gated on that state stays disabled. Sign-up, publishing
 *  a class and joining a cohort by code all failed this way in the 3-device
 *  journeys; on a slow phone it is what a real person meets.
 *
 *  So, for every page, without touching each form:
 *    1. `PRE_HYDRATION_INPUT_SCRIPT` runs inline as the body is parsed and
 *       remembers the last value typed into each text field (in a closure,
 *       never in a readable global — it can hold a password).
 *    2. `<PreHydrationInputReplay>` (root layout) replays each value into its
 *       field once React has claimed that field: the native value setter, then
 *       an `input` event, which is exactly what typing does — so the form's
 *       own onChange (formatting, validation) runs as if the person had typed.
 *       React's value tracker fires onChange only when its state really
 *       differs, so a field React already agrees with is left alone.
 *  It records only text-like inputs and textareas, and stops after 10 s.
 *
 *  ⚠️  ONLY WHAT REACT COULD NOT SEE (12 Oct 2026). The first version kept
 *      recording for 10 s, so typing AFTER hydration was replayed too — and a
 *      replayed change runs the form's onChange again. On /login/phone that
 *      cleared the "no account" panel the moment it appeared (3/3 devices in
 *      the journeys). A keystroke into a field React has already claimed
 *      (`__reactProps$…` on the node) was handled by React itself, so the
 *      recorder skips it and drops anything it held for that field.
 */
export const PRE_HYDRATION_INPUT_SCRIPT = `(function(){
if(window.__mpPreInput)return;
var rec=new Map(),on=true,skip=/^(checkbox|radio|file|submit|button|reset|image|hidden|range|color)$/;
function h(e){var t=e.target;if(!on||!t)return;var n=t.tagName;
if(n!=="INPUT"&&n!=="TEXTAREA")return;
if(n==="INPUT"&&skip.test((t.type||"").toLowerCase()))return;
for(var k in t){if(k.indexOf("__reactProps$")===0){rec.delete(t);return;}}
rec.set(t,t.value);}
document.addEventListener("input",h,true);
Object.defineProperty(window,"__mpPreInput",{value:{
take:function(){var a=[];rec.forEach(function(v,k){a.push([k,v]);});rec.clear();return a;},
stop:function(){on=false;document.removeEventListener("input",h,true);rec.clear();}
}});
})();`;

type Field = HTMLInputElement | HTMLTextAreaElement;
export type PreInputApi = { take(): [Field, string][]; stop(): void };

/** React attaches `__reactProps$<id>` to a DOM node when it claims it. */
export function isHydrated(el: Element): boolean {
  return Object.keys(el).some((k) => k.startsWith("__reactProps$"));
}

/** Put a remembered value back the way typing would. */
export function replayInto(el: Field, value: string): void {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const set = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (!set) return;
  /*
   * ⚠️  TWO STEPS, EMPTY FIRST (measured 11 Oct on Chromium and WebKit). React
   *     starts a hydrated field's change tracker at whatever the box holds, so
   *     when hydration KEPT the typed text but state is "", one input event
   *     with that same text reads as "no change" and onChange never fires —
   *     exactly the password case. Empty-then-value is a change either way.
   *     The PROTOTYPE setter, not `el.value =`: React tracks the instance
   *     setter, and going around it is what its change detection compares.
   */
  set.call(el, "");
  el.dispatchEvent(new Event("input", { bubbles: true }));
  set.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * One pass: replay every remembered field React has claimed; keep the rest
 * for the next pass. Returns the fields still waiting.
 */
export function replayPass(api: PreInputApi, pending: Map<Field, string>, doc: Document): Map<Field, string> {
  for (const [el, v] of api.take()) pending.set(el, v);
  for (const [original, value] of [...pending]) {
    let el: Field = original;
    // Replaced rather than reused (a hydration mismatch re-renders): same id.
    if (!el.isConnected && el.id) {
      const again = doc.getElementById(el.id);
      if (again instanceof HTMLInputElement || again instanceof HTMLTextAreaElement) el = again;
    }
    if (!el.isConnected) { pending.delete(original); continue; }
    if (!isHydrated(el)) continue;
    pending.delete(original);
    replayInto(el, value);
  }
  return pending;
}
