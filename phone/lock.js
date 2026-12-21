// The Face ID lock on the page (step 75). The hub does the checking
// (scripts/hub/phone-lock.ts); this asks the phone for a passkey and shows the
// lock screen. The passkey calls are done by hand: the page has no bundler.

/** Older than this, the lock screen fetches a fresh challenge before Face ID (the hub keeps one for 5 minutes). */
const OPTIONS_FRESH_MS = 4 * 60_000;

const bytesOf = (base64url) => Uint8Array.from(atob(base64url.replace(/-/g, "+").replace(/_/g, "/")), (letter) => letter.charCodeAt(0));
const base64urlOf = (buffer) => btoa(String.fromCharCode(...new Uint8Array(buffer))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

const withIds = (list) => (list ?? []).map((each) => ({ ...each, id: bytesOf(each.id) }));

export function creationOptionsOf(json) {
  return { ...json, challenge: bytesOf(json.challenge), user: { ...json.user, id: bytesOf(json.user.id) }, excludeCredentials: withIds(json.excludeCredentials) };
}

export function requestOptionsOf(json) {
  return { ...json, challenge: bytesOf(json.challenge), allowCredentials: withIds(json.allowCredentials) };
}

function credentialJsonOf(credential, response) {
  return { id: credential.id, rawId: base64urlOf(credential.rawId), type: credential.type, authenticatorAttachment: credential.authenticatorAttachment ?? undefined, clientExtensionResults: credential.getClientExtensionResults(), response };
}

export function registrationJsonOf(credential) {
  const { clientDataJSON, attestationObject } = credential.response;
  return credentialJsonOf(credential, { clientDataJSON: base64urlOf(clientDataJSON), attestationObject: base64urlOf(attestationObject), transports: credential.response.getTransports?.() ?? [] });
}

export function assertionJsonOf(credential) {
  const { clientDataJSON, authenticatorData, signature, userHandle } = credential.response;
  return credentialJsonOf(credential, {
    clientDataJSON: base64urlOf(clientDataJSON),
    authenticatorData: base64urlOf(authenticatorData),
    signature: base64urlOf(signature),
    ...(userHandle && { userHandle: base64urlOf(userHandle) }),
  });
}

/** What to say when the phone's passkey sheet ends without a passkey. */
function cancelledWords(problem, action) {
  return problem?.name === "NotAllowedError" ? `Face ID was cancelled. Tap ${action} to try again.` : `Face ID didn't go through. Tap ${action} to try again.`;
}

/**
 * The lock screen and the setup screen, one #lock screen in two modes.
 * Hooks from phone.js: `api` talks to the hub, `enter` hides every other
 * screen and stops their polls, `leave` goes back to where the page was,
 * `lockIsOn` hears whenever the page learns whether the lock is on.
 * @param {{ api: (path: string, body?: unknown) => Promise<any>, enter: () => void, leave: () => void, house: () => HTMLElement, showTitle: (heading: HTMLElement, words: string) => void, lockIsOn: (on: boolean) => void }} hooks
 */
export function startLock({ api, enter, leave, house, showTitle, lockIsOn }) {
  const screen = document.getElementById("lock");
  const heading = screen.querySelector("h1");
  const words = document.getElementById("lock-words");
  const go = document.getElementById("lock-go");
  const later = document.getElementById("lock-later");
  let fetched = null;
  let setupOptions = null;

  function paint(mode, title, said, button) {
    // The door page (step 159) has no house spot; the lock still has to paint there.
    const houseSpot = screen.querySelector(".pair-house");
    if (houseSpot !== null && houseSpot.childElementCount === 0) houseSpot.append(house());
    screen.dataset.mode = mode;
    showTitle(heading, title);
    words.textContent = said;
    go.textContent = button;
    go.disabled = false;
    later.hidden = mode !== "setup";
    enter();
  }

  async function freshOptions() {
    if (fetched !== null && Date.now() - fetched.at < OPTIONS_FRESH_MS) return fetched.options;
    fetched = null;
    const options = await api("lock/unlock-options", {});
    if (typeof options?.challenge === "string") fetched = { options, at: Date.now() };
    return options;
  }

  async function unlock({ quiet = false } = {}) {
    go.disabled = true;
    try {
      const options = await freshOptions();
      fetched = null;
      const credential = await navigator.credentials.get({ publicKey: requestOptionsOf(options) });
      const outcome = await api("lock/unlock", { response: assertionJsonOf(credential) });
      if (outcome?.unlocked === true) return leave();
      words.textContent = outcome?.reason ?? "Face ID didn't go through. Tap Unlock to try again.";
    } catch (problem) {
      if (!quiet) words.textContent = cancelledWords(problem, "Unlock");
    }
    go.disabled = false;
    freshOptions().catch(() => {});
  }

  async function setUp() {
    go.disabled = true;
    try {
      // Fetched when the screen showed, so Face ID starts inside the tap; Safari drops a tap held over a slow fetch.
      const options = setupOptions ?? (await api("lock/setup-options", {}));
      setupOptions = null;
      if (typeof options?.challenge !== "string") {
        words.textContent = options?.reason ?? "Setting up Face ID needs a fresh pair.";
        go.disabled = false;
        return;
      }
      const credential = await navigator.credentials.create({ publicKey: creationOptionsOf(options) });
      const outcome = await api("lock/setup", { response: registrationJsonOf(credential) });
      if (outcome?.unlocked === true) {
        lockIsOn(true);
        return leave();
      }
      words.textContent = outcome?.reason ?? "Face ID setup didn't go through. Tap Set up Face ID to try again.";
    } catch (problem) {
      words.textContent = cancelledWords(problem, "Set up Face ID");
    }
    go.disabled = false;
  }

  go.addEventListener("click", () => (screen.dataset.mode === "setup" ? setUp() : unlock()));
  later.addEventListener("click", leave);

  function showLocked() {
    if (!screen.hidden && screen.dataset.mode === "unlock") return;
    paint("unlock", "Locked", "The hub is locked. Face ID opens it.", "Unlock");
    freshOptions().catch(() => {});
  }

  /** The lock screen, trying Face ID where the phone allows it without a tap. */
  function askForFaceId() {
    showLocked();
    // Safari wants a tap to start Face ID; where it refuses, the Unlock button stays.
    if (!go.disabled) unlock({ quiet: true }).catch(() => {});
  }

  return {
    showLocked,
    /** A fresh open: ends whatever unlock the last visit left, so every open asks for Face ID. False when the lock is off. */
    async lockOnOpen(lockOn) {
      lockIsOn(lockOn);
      if (!lockOn) return false;
      await api("lock/lock", {}).catch(() => {});
      askForFaceId();
      return true;
    },
    /** The lock button: ends the unlock now and shows the lock screen. */
    async lockNow() {
      await api("lock/lock", {}).catch(() => {});
      showLocked();
    },
    /** Hidden: the hub starts the away clock. keepalive, so the call still goes out while the phone puts the page away. */
    away() {
      fetch("/api/lock/away", { method: "POST", credentials: "same-origin", keepalive: true }).catch(() => {});
    },
    /** Right after a pair through the served name: offers this phone's own passkey. */
    offerSetup(lockOn) {
      if (window.PublicKeyCredential === undefined) return leave();
      const said = lockOn ? "This hub is locked with Face ID. Set it up on this phone too." : "The lock is off until you set up Face ID. Then the hub asks for it every time you open it.";
      paint("setup", "Face ID", said, "Set up Face ID");
      setupOptions = null;
      api("lock/setup-options", {})
        .then((options) => {
          if (typeof options?.challenge === "string") setupOptions = options;
        })
        .catch(() => {});
    },
    /** Back in view: true when the hub is locked, after trying Face ID where the phone allows it without a tap. */
    async lockedOnReturn() {
      const state = await api("lock/state").catch(() => null);
      if (state !== null) lockIsOn(state.on === true);
      if (state?.on !== true || state.unlocked === true) return false;
      askForFaceId();
      return true;
    },
  };
}
