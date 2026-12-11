import { describe, expect, it } from "vitest";
import { qrModulesOf } from "../../widget/qr.js";

// Step 60b: the pinned phone link's QR code. The known vector was made with the `qrcode`
// npm package (MIT) at level M and mask 2, and checked module for module.

const LINK = "https://quiet-river-maple-stone.trycloudflare.com";
const LINK_AT_MASK_2 = [
  "1fc017b7f", "104f35d41", "175951c5d", "17550615d", "1755f125d", "1055c6d41", "1fd55557f", "1213f00", "17c7ca47c", "2bc9b66f", "943e9496",
  "183dbd89c", "1c7e7349a", "5b7a4a47", "1afd750d2", "39649dc", "1a69385b9", "b9316aef", "36cb40b6", "ca2c2d3d", "117d647bb", "1c1ef9241",
  "15ee8292e", "17bf97c9e", "12f01b7f0", "185f515", "1fce79754", "1058fdf1e", "175a105fa", "1756a4b97", "1756317e8", "1042a189c", "1fd3ee762",
];

function rowsAsHex(modules: boolean[][]): string[] {
  return modules.map((row) => BigInt(`0b${row.map((dark) => (dark ? 1 : 0)).join("")}`).toString(16));
}

describe("the QR encoder", () => {
  it("matches a known vector for a tunnel link", () => {
    expect(rowsAsHex(qrModulesOf(LINK, 2)!)).toEqual(LINK_AT_MASK_2);
  });

  it("picks the smallest version that fits and gives up past version 10", () => {
    expect(qrModulesOf("hi")!.length).toBe(21);
    expect(qrModulesOf(LINK)!.length).toBe(33);
    expect(qrModulesOf("y".repeat(213))!.length).toBe(57);
    expect(qrModulesOf("y".repeat(214))).toBeNull();
  });

  it("has its three finder squares whatever mask it picks", () => {
    const modules = qrModulesOf(LINK)!;
    const size = modules.length;
    for (const [x, y] of [[0, 0], [size - 7, 0], [0, size - 7]]) {
      expect(modules[y].slice(x, x + 7)).toEqual(Array(7).fill(true));
      expect(modules[y + 1].slice(x, x + 7)).toEqual([true, false, false, false, false, false, true]);
      expect(modules[y + 3].slice(x, x + 7)).toEqual([true, false, true, true, true, false, true]);
    }
  });
});
