# @queria-io/client

Call [Queria](https://queria.io/)'s APIs (geocoder, company-resolver) from JavaScript in the browser and in Node. To query and chart Queria's datasets, use [@queria-io/viz](https://github.com/queria-io/viz) instead.

This package is in 0.x. Breaking changes can happen in any release until 1.0.

## Company and address fields of a form

`@queria-io/client/autofill` shows suggestions under the company name and address fields of a form, and fills the other fields when one is chosen. It imports nothing else.

The APIs take a Queria API key. Create one at [queria.io/settings/developer-keys](https://queria.io/settings/developer-keys), register the page's origin (such as `https://example.com`) on it, and pass it as `key` in the script's URL.

```html
<script type="module" src="https://cdn.jsdelivr.net/npm/@queria-io/client@0.3/dist/autofill/define.js?key=qa_YOUR_KEY"></script>

<form>
  <input name="company" class="queria-company">
  <input name="corporate_number" class="queria-corporate-number">
  <input name="postal_code" class="queria-postal-code">
  <input name="address" class="queria-address">
  <input name="invoice_number" class="queria-invoice-number">
</form>
```

- `queria-company` suggests companies by name from [company-resolver](https://github.com/queria-io/company-resolver). Choosing one fills the fields of the same form: `queria-company` (the registered name), `queria-corporate-number`, `queria-company-kana`, `queria-address` (the head office), `queria-postal-code` (the head office's, as the National Tax Agency publishes it) and `queria-invoice-number` (the qualified invoice issuer number, while it is registered). Leave out the fields the form does not have.
- `queria-address` suggests prefectures, cities, towns and block numbers from the geocoder as the address is typed. Choosing one fills `queria-address` and, from a town on, `queria-postal-code`.
- Postal codes are written as `102-0094`. Fields are filled as if typed, with `input` and `change` events, so frameworks that listen to input events see the values. Outside a form, the fields of the whole page are filled.
- The list is `ul.queria-autofill`, with `li[aria-selected=true]` for the option chosen by the arrow keys; style them to match the page.

With a bundler, `autofill(root, options)` from `@queria-io/client/autofill` starts it for `root` and returns a function that stops it. `options` sets `key` (the API key), `limit` (1 to 10, 8 by default), `delay` (milliseconds after the last key, 200 by default), `companyApi` and `geocoderApi`. A page with a Content Security Policy needs `https://company-resolver.queria.io` and `https://geocoder.queria.io` in `connect-src`.
