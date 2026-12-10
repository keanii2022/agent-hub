export const PLAZA_ROUTE = "/";

export type KeyPress = {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  repeat?: boolean;
  defaultPrevented?: boolean;
  target?: unknown;
};

const FIELDS_THAT_TAKE_KEYS = ["INPUT", "TEXTAREA", "SELECT"];

/** True when the key was pressed in something the owner types or picks in: that key belongs to the field. */
export function isInAField(target: unknown): boolean {
  if (typeof target !== "object" || target === null) return false;
  const { tagName, isContentEditable } = target as { tagName?: unknown; isContentEditable?: unknown };
  return (
    isContentEditable === true ||
    (typeof tagName === "string" && FIELDS_THAT_TAKE_KEYS.includes(tagName.toUpperCase()))
  );
}
