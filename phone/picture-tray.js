// Pictures waiting to go with the next message (step 144), for a house chat
// and the hall alike: pasted into the message box, dropped on the chat or
// picked from the library, each shown as a small thumbnail with its own ×.
// Every picture is shrunk here before it leaves, so a run of phone photos
// crosses Tailscale quickly; the hub checks the same caps again.

/** Longest side of a sent picture: enough to read a screenshot or a phone photo, small enough to cross Tailscale quickly. */
const PICTURE_SIDE_AT_MOST = 2000;
const PICTURE_QUALITIES = [0.85, 0.7, 0.55];
/** The hub's cap on one picture (PHONE_SCREENSHOT_BYTES_AT_MOST), as base64 letters. */
const PICTURE_BASE64_AT_MOST = Math.floor((3 * 1024 * 1024 * 4) / 3);
/** As the hub's PICTURES_BYTES_AT_MOST_IN_ONE_MESSAGE, as base64 letters. */
const PICTURES_BASE64_AT_MOST = Math.floor((24 * 1024 * 1024 * 4) / 3);
const TOO_BIG_TOGETHER_WORDS = "Those pictures are too big together: 24 MB at most in one message. Send some now and the rest next.";
const UNREADABLE_WORDS = "A picture couldn't be read. Try a screenshot or a JPG.";

/** Reads a picked image, shrinks it on a canvas and gives it back as JPEG base64 under the hub's cap; null when it can't. */
export async function shrunkPicture(file) {
  // A data URL, not a blob: URL: the page's CSP lets images load from data: only.
  const dataUrl = await new Promise((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(String(reader.result));
    reader.onerror = () => fail(reader.error);
    reader.readAsDataURL(file);
  });
  const image = new Image();
  image.src = dataUrl;
  await image.decode();
  const scale = Math.min(1, PICTURE_SIDE_AT_MOST / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
  for (const quality of PICTURE_QUALITIES) {
    const jpeg = canvas.toDataURL("image/jpeg", quality);
    const base64 = jpeg.slice(jpeg.indexOf(",") + 1);
    if (base64.length <= PICTURE_BASE64_AT_MOST) return { dataUrl: jpeg, base64 };
  }
  return null;
}

/** The image files in a paste or a drop; none when it carries only words. */
function imagesIn(transfer) {
  return [...(transfer?.files ?? [])].filter((file) => file.type.startsWith("image/"));
}

let viewer = null;

/** A sent picture big, over everything; a tap anywhere or Escape closes it. */
export function showPictureBig(src) {
  if (viewer === null) {
    viewer = document.createElement("div");
    viewer.className = "picture-big";
    viewer.setAttribute("role", "dialog");
    viewer.setAttribute("aria-modal", "true");
    viewer.setAttribute("aria-label", "The picture, big. Tap to close.");
    viewer.tabIndex = -1;
    viewer.hidden = true;
    viewer.append(document.createElement("img"));
    // The tap that opened it ends in a click on it too; only a press that starts on it closes it.
    let pressed = false;
    viewer.addEventListener("pointerdown", () => (pressed = true));
    viewer.addEventListener("click", () => {
      if (pressed) viewer.hidden = true;
      pressed = false;
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !viewer.hidden) viewer.hidden = true;
    });
    document.body.append(viewer);
  }
  const image = viewer.querySelector("img");
  image.src = src;
  image.alt = "The picture you sent";
  viewer.hidden = false;
  viewer.focus();
}

/** A press that moves less than this is a tap, not a scroll. */
const TAP_SLACK_PX = 10;
const TAP_LONGEST_MS = 600;

/** Makes a sent thumbnail open big on a tap, or Enter when it has the focus. */
export function opensBig(image) {
  image.tabIndex = 0;
  image.setAttribute("role", "button");
  // Not "click": the press blurs the message box, the chat moves under the finger, and the click lands on whatever slid there.
  image.addEventListener("pointerdown", (down) => {
    const at = Date.now();
    document.addEventListener(
      "pointerup",
      (up) => {
        const still = Math.hypot(up.clientX - down.clientX, up.clientY - down.clientY) < TAP_SLACK_PX;
        if (still && Date.now() - at < TAP_LONGEST_MS && image.src !== "") showPictureBig(image.src);
      },
      { once: true },
    );
  });
  image.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && image.src !== "") showPictureBig(image.src);
  });
  return image;
}

/**
 * The tray for one chat: `row` shows the thumbnails, `field` takes pastes,
 * `dropOn` takes dropped files and `picker` is the hidden file input behind
 * the "Add a picture" item. `say` puts words in the chat's status line.
 */
export function startPictureTray({ row, field, dropOn, picker, say, closeGlyph }) {
  let pictures = [];
  // Pastes and picks shrink one at a time, in order, so ten phone photos don't all decode at once.
  let queue = Promise.resolve();
  // Bumped by clear(), so pictures still shrinking for a chat that was left don't land in the next one.
  let round = 0;

  function show() {
    row.hidden = pictures.length === 0;
    row.replaceChildren(
      ...pictures.map((picture, at) => {
        const tile = document.createElement("span");
        tile.className = "attached-picture";
        const thumb = document.createElement("img");
        thumb.src = picture.dataUrl;
        thumb.alt = `Picture ${at + 1} to send`;
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "attached-remove";
        remove.setAttribute("aria-label", `Remove picture ${at + 1}`);
        remove.title = "Remove";
        remove.append(closeGlyph());
        remove.addEventListener("click", () => {
          pictures = pictures.filter((each) => each !== picture);
          show();
        });
        tile.append(thumb, remove);
        return tile;
      }),
    );
  }

  function add(files) {
    if (files.length === 0) return queue;
    const ours = round;
    queue = queue.then(async () => {
      let unreadable = false;
      let tooMuch = false;
      for (const file of files) {
        const shrunk = await shrunkPicture(file).catch(() => null);
        if (ours !== round) return;
        if (shrunk === null) {
          unreadable = true;
          continue;
        }
        const total = pictures.reduce((sum, each) => sum + each.base64.length, 0);
        if (total + shrunk.base64.length > PICTURES_BASE64_AT_MOST) {
          tooMuch = true;
          break;
        }
        pictures = [...pictures, shrunk];
        show();
      }
      if (tooMuch) say(TOO_BIG_TOGETHER_WORDS);
      else if (unreadable) say(UNREADABLE_WORDS);
    });
    return queue;
  }

  // Words in the same paste still go into the field the usual way; only the images are taken here.
  field.addEventListener("paste", (event) => add(imagesIn(event.clipboardData)));
  dropOn.addEventListener("dragover", (event) => {
    if ([...(event.dataTransfer?.types ?? [])].includes("Files")) event.preventDefault();
  });
  dropOn.addEventListener("drop", (event) => {
    const files = imagesIn(event.dataTransfer);
    if (files.length === 0) return;
    event.preventDefault();
    add(files);
  });
  picker.addEventListener("change", () => {
    const files = [...(picker.files ?? [])];
    picker.value = "";
    add(files);
  });

  row.setAttribute("role", "group");
  row.setAttribute("aria-label", "Pictures to send");
  show();
  return {
    /** The waiting pictures as base64, in the order they were added. */
    images: () => pictures.map(({ base64 }) => base64),
    count: () => pictures.length,
    clear() {
      round += 1;
      pictures = [];
      show();
    },
  };
}
