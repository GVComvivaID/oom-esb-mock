# OOM ESB mock — southbound JSON APIs on a mock MySQL database

A runnable mock of the **Ooredoo Oman TIBCO ESB** for UDXP BFF development: all **36 operations** from the Oman ESB API list, in the ESB's own REST/JSON format (`header` + `requestPayload`, `USER_ID` / `TOKEN_ID` HTTP headers, HTTP 200 / 409 / 520), backed by a MySQL 8 database with fictional Omani test data.

Use it as the southbound target of the Oman TIBCO facade while the real ESB is not reachable. Swap the base URL to the real ESB later; the request and response shapes stay the same.

> All data is invented. 21 of the 36 paths come from ESB Integration Spec v4.7; **15 paths are assumed** because the spec has no URL for them (marked in `GET /catalog` and in the table below). Response field names are the mock's own simplification of the spec; check field-level mappings against Spec v4.7 before coding the facade's mappers.

## 1. Set up

### Option A · Docker (MySQL and the API together)

```bash
docker compose up --build
# MySQL loads db/01_schema.sql and db/02_seed.sql on first start; the API waits for it
curl http://localhost:8080/health        # {"status":"UP","db":"UP","operations":36}
```

Reset the data: `docker compose down -v && docker compose up --build`.

### Option B · Local MySQL 8 and Node.js 18+

```bash
npm install
# 1. create the database, the app user (oom / oom_pass) and load schema + seed
MYSQL_ADMIN_USER=root MYSQL_ADMIN_PASSWORD=<root password> npm run db:init
# 2. start the API (reads the variables in .env.example; defaults shown there)
npm start                                  # OOM ESB mock on :8080 with 36 operations
```

Running `npm run db:init` again drops and reloads the database, which is the reset.

### Configuration (environment variables)

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | 8080 | API port |
| `MOCK_AUTH` | on | `off` skips the `USER_ID` / `TOKEN_ID` check |
| `ESB_USER_ID` / `ESB_TOKEN_ID` | udxp_bff / mock-token-123 | Credentials the mock accepts |
| `MOCK_LATENCY_MS` | 0 | Delay added to every response, to imitate ESB latency |
| `DB_HOST` `DB_PORT` `DB_USER` `DB_PASSWORD` `DB_NAME` | 127.0.0.1 3306 oom oom_pass oom_esb_mock | MySQL connection |

## 2. Call an API

Every operation is a `POST` with the same envelope:

```bash
curl -X POST http://localhost:8080/accountmgmt-app/v1/subscriber/balance/retrieve \
  -H "Content-Type: application/json" -H "USER_ID: udxp_bff" -H "TOKEN_ID: mock-token-123" \
  -d '{
    "header": { "transactionId": "1700001", "activityName": "GET_SUBSCRIBER_BALANCE", "timeStamp": "2026-12-11T10:00:00",
                "additionalInformation": [{ "name": "CHANNEL", "value": "mobileApp" }] },
    "requestPayload": { "additionalInformation": [
        { "name": "SUBSCRIBER_NUMBER", "value": "96891000002" },
        { "name": "PAYMENT_TYPE", "value": "PREPAID" },
        { "name": "REQUEST_MAIN_ACCOUNT_BALANCE_FLAG", "value": "TRUE" } ] }
  }'
```

Success (HTTP 200):

```json
{ "header": { "interfaceId": "AccountMgmt.RetrieveAccountDetails.ReqResp.REST", "transactionId": "1700001", "timeStamp": "..." },
  "responsePayload": { "subscriberNumber": "96891000002", "paymentType": "Prepaid", "lineStatus": "ACTIVE",
    "mainAccount": { "balance": 12.35, "currency": "OMR", "expiryDate": "..." },
    "dedicatedAccounts": [{ "type": "DATA", "total": 18432, "used": 10240, "remaining": 8192, "unit": "MB" }] },
  "additionalInformation": [{ "name": "RESPONSE_CODE", "value": "0" }, { "name": "RESPONSE_MESSAGE", "value": "Success" }] }
```

**Input fields.** The mock reads a field from `requestPayload` whether it is sent flat (`"MSISDN": "..."`), as a `name`/`value` pair in an `additionalInformation` list, or nested one level down. Names are matched without case or underscores (`SUBSCRIBER_NUMBER` = `subscriberNumber`). MSISDNs are accepted as `9XXXXXXX`, `9689XXXXXXX`, `+968…` or `00968…`.

**`header.activityName` selects the use-case** of an operation (for example `GET_BILLING_INQUIRY` or `GET_LEGAL_FEE`). It is required; `GET /catalog` lists the valid values per path.

### Errors

| HTTP | errorCode | When |
|---|---|---|
| 401 | 10010 | Wrong or missing `USER_ID` / `TOKEN_ID` |
| 409 | 10001 | Mandatory field missing (including `header.transactionId` or `activityName`) |
| 409 | 10003 | Invalid value (unknown `activityName`, bad MSISDN, out-of-range day…) |
| 409 | 10012 | Record not found |
| 409 | 10013 | Business rule failed (voucher used, number not reserved, not enough points…) |
| 520 | 99999 | Unexpected error (database down etc.) |

```json
{ "header": { ... }, "error": { "errorCode": "10013", "errorMessage": "Voucher is USED" },
  "additionalInformation": [{ "name": "RESPONSE_CODE", "value": "10013" }, { "name": "RESPONSE_MESSAGE", "value": "Voucher is USED" }] }
```

The meaning given to each code here is the mock's assumption; align it with the ESB team's error catalogue.

### Helper endpoints

- `GET /catalog` — every operation with path, activityName values, interfaceId and whether the path is from the spec or assumed
- `GET /health` — API and database status
- `GET /audit?limit=50` — last calls with transactionId, activity, HTTP status and result code (stored in `api_audit`)

## 3. The 36 operations

| # | Operation | POST path | activityName values | Path source |
|---|---|---|---|---|
| 1 | RetrieveProductOfferings | `/productmgmt-app/v1/product/retrieve/offerings` | RETRIEVE_PRODUCT_OFFERINGS_BASE_ADDON_PLANS, RETRIEVE_PRODUCT_OFFERINGS_BASE_PLANS, RETRIEVE_PRODUCT_OFFERINGS_ADDON_PLANS | Spec v4.7 |
| 2 | RetrieveSpecialOffers | `/productmgmt-app/v1/product/retrieve/specialoffers` | RETRIEVE_SPECIAL_OFFERS | assumed |
| 3 | RetrieveCustomerSubscriptions | `/subscriptionmgmt-app/v1/subscriptions/retrieve` | RETRIEVE_CUSTOMER_SUBSCRIPTIONS | Spec v4.7 |
| 4 | RetrieveAgreementSpecification | `/agreementmgmt-app/v1/agreement/specification/retrieve` | RETRIEVE_COMMITMENTS | assumed |
| 5 | RetrieveNumberInformation | `/resourcemgmt-app/v1/resource/numberinformation/retrieve` | RETRIEVE_NUMBER_INFORMATION | Spec v4.7 |
| 6 | ReserveUnreserveNumber | `/resourcemgmt-app/v1/reserveresources/reserveunreservenumber` | RESERVE_RESOURCE, UNRESERVE_RESOURCE, RESERVE_RESOURCE_PERMANENT | Spec v4.7 |
| 7 | ValidateResource | `/resourcemgmt-app/v1/resources/validate` | VALIDATE_SIM_MSISDN_PAIR, VALIDATE_USSD_MOBILE_NUMBER, VALIDATE_SIM | Spec v4.7 |
| 8 | RetrieveResourceAttributes | `/resourcemgmt-app/v1/resource/retrieve/attributes` | RETRIEVE_MOBILE_RESOURCE_ATTRIBUTES, RETRIEVE_FIXED_RESOURCE_ATTRIBUTES, RETRIEVE_ICCID | Spec v4.7 |
| 9 | RetrieveSimAndPUKInformation | `/resourcemgmt-app/v1/resource/retrieve/simandpukinfo` | RETRIEVE_SIM_PUK | Spec v4.7 |
| 10 | CheckServiceQualification | `/servicequalificationmgmt-app/v1/servicequalification/check` | CHECK_SERVICE_QUALIFICATION | Spec v4.7 |
| 11 | ValidateCreditLimit | `/accountmgmt-app/v1/account/creditlimit/validate` | VALIDATE_CREDIT_LIMIT_ACTIVATION, VALIDATE_CREDIT_LIMIT_MIGRATION | Spec v4.7 |
| 12 | RetrieveAvailableTechnology | `/servicequalificationmgmt-app/v1/available/technology/retrieve` | RETRIEVE_AVAILABLE_TECH | Spec v4.7 |
| 13 | RetrieveCustomer | `/customermgmt-app/v1/customer/retrieve` | RETRIEVE_CUSTOMER, RETRIEVE_CUSTOMER_STATUS_INFO | Spec v4.7 |
| 14 | CreateCustomer | `/customermgmt-app/v1/customer/create` | CREATE_CUSTOMER | assumed |
| 15 | SubmitCart | `/ordermgmt-app/v1/cart/submit` | SUBMIT_CART_ACTV_PREPAID, SUBMIT_CART_ACTV_POSTPAID, SUBMIT_CART_CHANGE_PLAN, SUBMIT_CART_ADD_ADDON, SUBMIT_CART_CHANGE_SIM | Spec v4.7 |
| 16 | UploadDocument | `/documentmgmt-app/v1/docs/upload` | UPLOAD_DOCUMENTS | Spec v4.7 |
| 17 | GetBillingInquiry | `/customerbillmgmt-app/v1/billing/inquiry/get` | GET_BILLING_INQUIRY, GET_LEGAL_FEE | Spec v4.7 |
| 18 | RetrieveCustomerBill | `/customerbillmgmt-app/v1/customer/bill/retrieve` | GET_BILL_HISTORY, REQUEST_INTERIM_BILL, GET_INTERIM_BILL_DETAILS, DOWNLOAD_INTERIM_BILL, DOWNLOAD_BILL | Spec v4.7 |
| 19 | MangeBillingAccount | `/accountmgmt-app/v1/billingaccount/manage` | UPDATE_BILLING_ACCOUNT | assumed |
| 20 | GetSubscriberBalance | `/accountmgmt-app/v1/subscriber/balance/retrieve` | GET_SUBSCRIBER_BALANCE, GET_PAYG_BLOCK_STATUS | Spec v4.7 |
| 21 | Refill | `/accountmgmt-app/v1/subscriber/refill` | VOUCHER_REFILL | assumed |
| 22 | RetrieveUsageHistory | `/usagemgmt-app/v1/usage/history/retrieve` | RETRIEVE_USAGE_HISTORY | Spec v4.7 |
| 23 | RetrieveRechargeHistory | `/usagemgmt-app/v1/recharge/history/retrieve` | RETRIEVE_RECHARGE_HISTORY | Spec v4.7 |
| 24 | RetrievePurchaseHistory | `/usagemgmt-app/v1/purchase/history/retrieve` | RETRIEVE_PURCHASE_HISTORY | Spec v4.7 |
| 25 | SubscribeToLoyaltyPoints | `/loyaltymgmt-app/v1/loyalty/subscribe` | SUBSCRIBE_LOYALTY | assumed |
| 26 | retrieveBasicLoyaltySubscDetails | `/loyaltymgmt-app/v1/loyalty/subscription/details/retrieve` | RETRIEVE_LOYALTY_DETAILS | assumed |
| 27 | retrieveRedemptionOptions | `/loyaltymgmt-app/v1/loyalty/redemption/options/retrieve` | RETRIEVE_REDEMPTION_OPTIONS | assumed |
| 28 | RedeemPoints | `/loyaltymgmt-app/v1/loyalty/points/redeem` | REDEEM_POINTS | assumed |
| 29 | RetrievePointsHistory | `/loyaltymgmt-app/v1/loyalty/points/history/retrieve` | RETRIEVE_POINTS_HISTORY | assumed |
| 30 | RetrievePaymentDetails | `/paymentmgmt-app/v1/transaction/details/retrieve` | RETRIEVE_PAYMENT_HISTORY, RECEIVALBLE_AGE_HISTORY | Spec v4.7 |
| 31 | GetDirectDebitInfo | `/payment-app/directdebitservices/getdirectdebitinfo` | GET_DIRECT_DEBIT_INFO | assumed |
| 32 | CancelDirectDebit | `/payment-app/directdebitservices/canceldirectdebit` | CANCEL_DIRECT_DEBIT | Spec v4.7 |
| 33 | UpdateDirectDebit | `/payment-app/directdebitservices/updatedirectdebit` | UPDATE_DIRECT_DEBIT_DATE, UPDATE_DIRECT_DEBIT_AMOUNT | assumed |
| 34 | RemoveDirectDebitCard | `/payment-app/directdebitservices/removedirectdebitcard` | REMOVE_DIRECT_DEBIT_CARD | assumed |
| 35 | GetUnsubscribeReasons | `/payment-app/directdebitservices/getunsubscribereasons` | GET_UNSUBSCRIBE_REASONS | assumed |
| 36 | TrackTicket | `/troubleticketmgmt-app/v1/ticket/track` | TRACK_TICKET | assumed |

**Direct debit.** Spec v4.7 gives UpdateDirectDebit and RemoveDirectDebitCard the same URL as CancelDirectDebit. The mock serves all three on `/payment-app/directdebitservices/canceldirectdebit`, chosen by `activityName`, and also on their own assumed paths. Raise this with the ESB team.

## 4. Test it

```bash
npm run smoke          # 44 sample calls covering all 36 operations, against BASE_URL (default http://localhost:8080)
npm run postman        # writes postman/OOM_ESB_Mock.postman_collection.json (variables: baseUrl, userId, tokenId)
```

The smoke test writes data (activation, refill, redemption…), so run `npm run db:init` (or `docker compose down -v`) to start clean before running it again.

## 5. Test data cheat sheet

| What | Values |
|---|---|
| Postpaid line, bills, direct debit, Nojoom GOLD, commitment | `96891000001` · customer `CUST1001` · account `ACC5001` · Civil ID `90123456` |
| Prepaid line with balance, usage, recharges, purchases | `96891000002` (same customer) |
| Prepaid eSIM line, low data | `96891000003` · `CUST1002` · `ACC5002` · Civil ID `90234567` |
| Expat prepaid, Nojoom SILVER | `96891000004` · `CUST1003` · resident card `R7788990` |
| Corporate postpaid, overdue bill | `96891000005` · `CUST1004` · `ACC5004` |
| Fibre line | FDN `96822000001` |
| Suspended line (business-rule errors) | `96891000007` · `CUST1005` |
| Free numbers / reserved / assigned | `96891100001`–`04`, gold `96891122222` · reserved `96891100008` · assigned `96891100009` |
| Free SIMs | physical `8996802201000000101` · eSIM `…0102`, `…0103` |
| Vouchers | new `1234567890123456` (OMR 5), `2345678901234567` (OMR 10) · used `3456789012345678` · expired `4567890123456789` |
| Port-in numbers (other operator) | any `96892…`, `96893…`, `96899…` |
| Coverage | Al Khuwair lat 23.595 / lng 58.41 (FTTH, 5G) · Seeb 23.67 / 58.18 (5G) · Nizwa 22.93 / 57.53 (4G) |
| Products | `HALA_PLUS_6/11/20` (prepaid) · `SHAHRY_10/20/35` (postpaid) · add-ons `ADD_DATA_5GB`, `ADD_SOCIAL_10`, `ADD_INTL_60`, `ROAM_GCC_3GB` · fibre `FIBER_100/500` |

A typical activation flow: `RetrieveNumberInformation` → `ReserveUnreserveNumber` (RESERVE_RESOURCE) → `CreateCustomer` → `UploadDocument` → `ValidateResource` (VALIDATE_SIM) → `SubmitCart` (SUBMIT_CART_ACTV_PREPAID with MSISDN, ICCID, customerId and `cartItems`).

## 6. Use it from the UDXP BFF

Point the Oman TIBCO facade (the southbound adapter behind the BFF connectors) at the mock:

```
OMAN_ESB_BASE_URL=http://localhost:8080
OMAN_ESB_USER_ID=udxp_bff
OMAN_ESB_TOKEN_ID=mock-token-123
```

The facade builds `{ header, requestPayload }`, sends `USER_ID` / `TOKEN_ID`, and maps `responsePayload` to the TMF resources the connectors expect (for example GetBillingInquiry → TMF666 BillingAccount). Moving to the real ESB is a change of these three values, plus any field-name corrections found when the facade's mappers are checked against Spec v4.7.

## 7. Project layout

```
db/01_schema.sql       28 tables: customers, billing accounts, subscriptions, SIMs, number pool, products, balances,
                       bills, payments, direct debits, vouchers, usage, purchases, tickets, agreements, Nojoom, coverage …
db/02_seed.sql         fictional Omani test data
src/server.js          routing by path + activityName, auth, envelope, errors, audit, /catalog, /health
src/lib/esb.js         request parsing, response and error envelopes, MSISDN normalisation
src/lib/db.js          MySQL pool and transaction helper
src/ops/*.js           one file per ESB module, one object per operation (path, activityNames, handler)
src/samples.js         one valid sample request per use-case (smoke test + Postman)
scripts/               db-init, smoke test, Postman generator
```

To add an operation, add an object to the right `src/ops/*.js` file with `name`, `path`, `activities`, `interfaceId` and an async `handler({ r, activity })` that returns the `responsePayload` or throws `new EsbError('NOT_FOUND' | 'BUSINESS' | 'INVALID' | 'MANDATORY', message)`.

## Deploy free on the internet (Render + TiDB Cloud)

1. **Database (TiDB Cloud Starter, free):** create a cluster → Connect → note host, port 4000, user (`xxxx.root`), password.
2. **GitHub:** push this folder to a new repo (branch `main`).
3. **Repo settings → Secrets and variables → Actions:**
   - Secrets: `DB_HOST`, `DB_USER`, `DB_PASSWORD`, `ESB_TOKEN_ID` (set after step 4)
   - Variable: `BASE_URL` = your Render URL
4. **Render:** New → Blueprint → pick the repo → fill `DB_HOST`, `DB_USER`, `DB_PASSWORD` → Apply. Copy the generated `ESB_TOKEN_ID` from Environment.
5. **Load data:** GitHub → Actions → "Load mock data" → Run workflow.
6. **Test:** `https://<service>.onrender.com/health`, then Actions → "Smoke test (public URL)".

Free-tier notes: the service sleeps after 15 min idle (first call ~1 min); every push to `main` redeploys and re-runs the smoke test (which reloads the data).
