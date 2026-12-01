// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { autofill, postalCode } from "./index.js";

const ANSWERS: Record<string, unknown> = {
  "/v1/autocomplete?name=": { candidates: [{ corporate_number: "1000000000001", name: "見本商事株式会社", prefecture: "愛知県", city: "名古屋市" }] },
  "/v1/reverse": {
    corporate_number: "1000000000001",
    name: "見本商事株式会社",
    furigana: "ミホンショウジ",
    prefecture: "愛知県",
    city: "名古屋市",
    postal_code: "4710001",
    street_number: "見本町１番地",
    invoice: { registration_number: "T1000000000001", status: "registered" },
  },
  "/v1/autocomplete?address=": { results: [{ address: "東京都千代田区紀尾井町", level: "machiaza", postal_code: "1020094" }] },
};

const fakeFetch = vi.fn(async (url: string) => {
  const key = Object.keys(ANSWERS).find((k) => url.includes(k));
  return new Response(JSON.stringify(key ? ANSWERS[key] : {}), { status: key ? 200 : 404 });
});

const FORM = `<form>
  <input class="queria-company"><input class="queria-corporate-number"><input class="queria-company-kana">
  <input class="queria-postal-code"><input class="queria-address"><input class="queria-invoice-number">
</form>`;

const field = (name: string) => {
  const el = document.querySelector<HTMLInputElement>(`.queria-${name}`);
  if (!el) throw new Error(`no field ${name}`);
  return el;
};

const type = (input: HTMLInputElement, value: string) => {
  input.focus();
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
};

const key = (input: HTMLInputElement, k: string) => input.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));

let stop = () => {};
afterEach(() => {
  stop();
  fakeFetch.mockClear();
  document.body.innerHTML = "";
});

const start = () => {
  document.body.innerHTML = FORM;
  stop = autofill(document, { fetch: fakeFetch as unknown as typeof fetch, delay: 0 });
};

describe("autofill", () => {
  it("shows nothing when the API refuses the call", async () => {
    document.body.innerHTML = FORM;
    const refused = vi.fn(async () => new Response("{}", { status: 429 }));
    stop = autofill(document, { fetch: refused as unknown as typeof fetch, delay: 0 });
    type(field("address"), "東京都");
    await vi.waitFor(() => expect(refused).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 10));
    expect(document.querySelectorAll(".queria-autofill li")).toHaveLength(0);
  });

  it("sends the API key with every call", async () => {
    document.body.innerHTML = FORM;
    stop = autofill(document, { fetch: fakeFetch as unknown as typeof fetch, delay: 0, key: "qa_test" });
    type(field("address"), "東京都");
    await vi.waitFor(() => expect(fakeFetch).toHaveBeenCalled());
    expect(String(fakeFetch.mock.calls[0]?.[0])).toContain("key=qa_test");
  });

  it("fills the form from the company chosen", async () => {
    start();
    type(field("company"), "見本");
    await vi.waitFor(() => expect(document.querySelectorAll(".queria-autofill li")).toHaveLength(1));
    expect(document.querySelector(".queria-autofill li")?.textContent).toBe("見本商事株式会社愛知県名古屋市");
    key(field("company"), "ArrowDown");
    key(field("company"), "Enter");
    await vi.waitFor(() => expect(field("postal-code").value).toBe("471-0001"));
    expect(field("company").value).toBe("見本商事株式会社");
    expect(field("corporate-number").value).toBe("1000000000001");
    expect(field("company-kana").value).toBe("ミホンショウジ");
    expect(field("address").value).toBe("愛知県名古屋市見本町1番地");
    expect(field("invoice-number").value).toBe("T1000000000001");
    expect(document.querySelector(".queria-autofill")).toBeNull();
    // One lookup fills every field, and filling the address field does not ask the geocoder for suggestions
    expect(fakeFetch.mock.calls.map(([u]) => new URL(u).pathname)).toEqual(["/v1/autocomplete", "/v1/reverse"]);
  });

  it("keeps a field typed in while the company's lookups run, and fills the rest", async () => {
    let release = () => {};
    const slow = vi.fn(async (url: string) => {
      if (url.includes("/v1/reverse")) await new Promise<void>((r) => (release = r));
      return fakeFetch(url);
    });
    document.body.innerHTML = FORM;
    stop = autofill(document, { fetch: slow as unknown as typeof fetch, delay: 0 });
    type(field("company"), "見本");
    await vi.waitFor(() => expect(document.querySelector(".queria-autofill li")).not.toBeNull());
    key(field("company"), "ArrowDown");
    key(field("company"), "Enter");
    await vi.waitFor(() => expect(slow.mock.calls.some(([u]) => u.includes("/v1/reverse"))).toBe(true));
    type(field("address"), "手で書いた住所");
    release();
    await vi.waitFor(() => expect(field("corporate-number").value).toBe("1000000000001"));
    expect(field("address").value).toBe("手で書いた住所");
  });

  it("works on the document of another frame", async () => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    const doc = frame.contentDocument;
    if (!doc) throw new Error("no frame document");
    doc.body.innerHTML = FORM;
    stop = autofill(doc, { fetch: fakeFetch as unknown as typeof fetch, delay: 0 });
    const company = doc.querySelector<HTMLInputElement>(".queria-company");
    if (!company) throw new Error("no field");
    company.focus();
    company.value = "見本";
    company.dispatchEvent(new (doc.defaultView?.Event ?? Event)("input", { bubbles: true }));
    await vi.waitFor(() => expect(doc.querySelector(".queria-autofill li")).not.toBeNull());
  });

  it("fills the postal code from the address chosen", async () => {
    start();
    type(field("address"), "東京都千代田区紀尾");
    await vi.waitFor(() => expect(document.querySelector(".queria-autofill li")).not.toBeNull());
    document.querySelector(".queria-autofill li")?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    await vi.waitFor(() => expect(field("postal-code").value).toBe("102-0094"));
    expect(field("address").value).toBe("東京都千代田区紀尾井町");
  });

  it("closes the list on Escape and when the field is emptied", async () => {
    start();
    type(field("company"), "見本");
    await vi.waitFor(() => expect(document.querySelector(".queria-autofill")).not.toBeNull());
    key(field("company"), "Escape");
    expect(document.querySelector(".queria-autofill")).toBeNull();
    type(field("company"), "");
    expect(fakeFetch).toHaveBeenCalledTimes(1);
  });

  it("does not reopen the list from a request still waiting after Escape or a choice", async () => {
    start();
    type(field("company"), "見本");
    await vi.waitFor(() => expect(document.querySelector(".queria-autofill")).not.toBeNull());
    type(field("company"), "見本商");
    key(field("company"), "Escape");
    await new Promise((r) => setTimeout(r, 20));
    expect(document.querySelector(".queria-autofill")).toBeNull();

    type(field("company"), "見本");
    await vi.waitFor(() => expect(document.querySelector(".queria-autofill")).not.toBeNull());
    type(field("company"), "見本商");
    key(field("company"), "ArrowDown");
    key(field("company"), "Enter");
    await vi.waitFor(() => expect(field("postal-code").value).toBe("471-0001"));
    await new Promise((r) => setTimeout(r, 20));
    expect(document.querySelector(".queria-autofill")).toBeNull();
  });

  it("does not open the list after Escape pressed before it opened", async () => {
    document.body.innerHTML = FORM;
    stop = autofill(document, { fetch: fakeFetch as unknown as typeof fetch, delay: 10 });
    type(field("company"), "見本");
    key(field("company"), "Escape");
    await new Promise((r) => setTimeout(r, 30));
    expect(fakeFetch).not.toHaveBeenCalled();
    expect(document.querySelector(".queria-autofill")).toBeNull();
  });

  it("keeps the defaults for options given as undefined", async () => {
    document.body.innerHTML = FORM;
    stop = autofill(document, { fetch: fakeFetch as unknown as typeof fetch, delay: 0, companyApi: undefined });
    type(field("company"), "見本");
    await vi.waitFor(() => expect(fakeFetch).toHaveBeenCalled());
    expect(fakeFetch.mock.calls[0]?.[0]).toMatch(/^https:\/\/company-resolver\.queria\.io\/v1\/autocomplete\?/);
  });

  it("leaves the keys of an IME conversion to the IME", async () => {
    start();
    type(field("company"), "見本");
    await vi.waitFor(() => expect(document.querySelector(".queria-autofill")).not.toBeNull());
    const ime = (k: string) =>
      field("company").dispatchEvent(new KeyboardEvent("keydown", { key: k, isComposing: true, bubbles: true }));
    ime("ArrowDown");
    ime("Enter");
    expect(document.querySelector(".queria-autofill li[aria-selected=true]")).toBeNull();
    expect(document.querySelector(".queria-autofill")).not.toBeNull();
  });

  it("closes the list when the page scrolls, but not when the list does", async () => {
    start();
    type(field("company"), "見本");
    await vi.waitFor(() => expect(document.querySelector(".queria-autofill")).not.toBeNull());
    document.querySelector(".queria-autofill")?.dispatchEvent(new Event("scroll"));
    expect(document.querySelector(".queria-autofill")).not.toBeNull();
    document.dispatchEvent(new Event("scroll"));
    expect(document.querySelector(".queria-autofill")).toBeNull();
  });

  it("empties the fields the company chosen has no value for", async () => {
    const reverse = ANSWERS["/v1/reverse"];
    ANSWERS["/v1/reverse"] = { ...(reverse as object), furigana: null, invoice: null };
    try {
      start();
      field("company-kana").value = "マエノカイシャ";
      field("invoice-number").value = "T9999999999999";
      type(field("company"), "見本");
      await vi.waitFor(() => expect(document.querySelector(".queria-autofill li")).not.toBeNull());
      key(field("company"), "ArrowDown");
      key(field("company"), "Enter");
      await vi.waitFor(() => expect(field("postal-code").value).toBe("471-0001"));
      expect(field("company-kana").value).toBe("");
      expect(field("invoice-number").value).toBe("");
    } finally {
      ANSWERS["/v1/reverse"] = reverse;
    }
  });

  it("keeps Escape on an open list from closing the dialog around it", async () => {
    start();
    type(field("company"), "見本");
    await vi.waitFor(() => expect(document.querySelector(".queria-autofill")).not.toBeNull());
    const e = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    field("company").dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    expect(document.querySelector(".queria-autofill")).toBeNull();
  });

  it("ignores other inputs", async () => {
    start();
    type(field("corporate-number"), "118");
    await new Promise((r) => setTimeout(r, 10));
    expect(fakeFetch).not.toHaveBeenCalled();
  });
});

describe("postalCode", () => {
  it("puts a hyphen after the third digit", () => expect(postalCode("1020094")).toBe("102-0094"));
  it("keeps a missing code missing", () => expect(postalCode(null)).toBeUndefined());
});
