# Purchase workflow browser tests

These tests use headless Microsoft Edge and the local test credentials from `.env.local.test`.

From the repository root, install the browser test dependency once:

```powershell
npm install --prefix tests/browser --ignore-scripts
```

Run the validation, mobile layout, and print/PDF checks against a running local test app:

```powershell
npm run dev:test
npm run test:purchase-browser
```

For the persisted product → vendor → purchase order → purchase entry test, start the dedicated QA instance in one terminal and run the test in another:

```powershell
npm run dev:test -- --browser-qa --port 3003
$env:FANZZY_BROWSER_URL = "http://localhost:3003"
npm run test:purchase-persist
```

The persisted test creates uniquely named records in `.local-browser-qa/postgres`. It cannot target the regular local database or a deployed site. A fresh QA database has no vendor, so run the persisted test before `test:purchase-browser` if both suites target port 3003.

The local PostgreSQL integration test is separate:

```powershell
npm run test:purchase-db
```
