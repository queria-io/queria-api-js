// Importing this module shows suggestions under the company name and address fields of the page.
// The API key comes from the module's URL: `define.js?key=qa_...`
import { autofill } from "./index.js";

autofill(document, { key: new URL(import.meta.url).searchParams.get("key") ?? undefined });
