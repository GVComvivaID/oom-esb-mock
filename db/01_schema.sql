-- OOM ESB mock database (MySQL 8). Fictional test data only.
CREATE DATABASE IF NOT EXISTS oom_esb_mock CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE oom_esb_mock;

CREATE TABLE customers (
  customer_id     VARCHAR(20) PRIMARY KEY,
  customer_type   CHAR(1) NOT NULL DEFAULT 'C',          -- C consumer, B business
  first_name      VARCHAR(60) NOT NULL,
  last_name       VARCHAR(60) NOT NULL,
  id_type         VARCHAR(20) NOT NULL,                  -- CIVIL_ID, PASSPORT, RESIDENT_CARD
  id_number       VARCHAR(30) NOT NULL,
  id_expiry       DATE,
  birth_date      DATE,
  nationality     VARCHAR(40),
  email           VARCHAR(120),
  credit_class    VARCHAR(20) DEFAULT 'STANDARD',
  status          VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
  created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_doc (id_type, id_number)
);

CREATE TABLE billing_accounts (
  account_number  VARCHAR(20) PRIMARY KEY,
  customer_id     VARCHAR(20) NOT NULL,
  bill_format     VARCHAR(20) NOT NULL DEFAULT 'E_BILL',  -- E_BILL, PAPER, SMS
  bill_email      VARCHAR(120),
  bill_language   CHAR(2) DEFAULT 'en',
  bill_cycle_day  TINYINT DEFAULT 1,
  credit_limit    DECIMAL(10,3) DEFAULT 0,
  status          VARCHAR(20) DEFAULT 'ACTIVE',
  FOREIGN KEY (customer_id) REFERENCES customers(customer_id)
);

CREATE TABLE products (
  product_id      VARCHAR(30) PRIMARY KEY,
  name_en         VARCHAR(80) NOT NULL,
  name_ar         VARCHAR(80),
  product_type    VARCHAR(10) NOT NULL,                  -- Mobile, Fixed
  line_type       VARCHAR(10) NOT NULL,                  -- Prepaid, Postpaid
  category        VARCHAR(10) NOT NULL,                  -- BASE, ADDON, BYOP
  catalog_code    VARCHAR(40) NOT NULL,                  -- mainAndAddonPlans, roaming, ...
  price           DECIMAL(10,3) NOT NULL,
  validity_days   INT DEFAULT 30,
  data_mb         INT DEFAULT 0,
  voice_min       INT DEFAULT 0,
  sms             INT DEFAULT 0,
  is_special      TINYINT DEFAULT 0,
  status          VARCHAR(10) DEFAULT 'ACTIVE'
);

CREATE TABLE sims (
  iccid           VARCHAR(22) PRIMARY KEY,
  imsi            VARCHAR(16),
  sim_type        VARCHAR(10) NOT NULL DEFAULT 'PHYSICAL', -- PHYSICAL, ESIM
  puk1            VARCHAR(10),
  puk2            VARCHAR(10),
  eid             VARCHAR(40),
  smdp_address    VARCHAR(80),
  activation_code VARCHAR(120),
  status          VARCHAR(12) DEFAULT 'AVAILABLE'         -- AVAILABLE, IN_USE
);

CREATE TABLE subscriptions (
  msisdn          VARCHAR(12) PRIMARY KEY,
  customer_id     VARCHAR(20) NOT NULL,
  account_number  VARCHAR(20) NOT NULL,
  line_type       VARCHAR(10) NOT NULL,                  -- Mobile, Fixed
  payment_type    VARCHAR(10) NOT NULL,                  -- Prepaid, Postpaid
  plan_id         VARCHAR(30) NOT NULL,
  iccid           VARCHAR(22),
  status          VARCHAR(12) NOT NULL DEFAULT 'ACTIVE',
  activated_at    DATE,
  FOREIGN KEY (customer_id) REFERENCES customers(customer_id),
  FOREIGN KEY (account_number) REFERENCES billing_accounts(account_number),
  FOREIGN KEY (plan_id) REFERENCES products(product_id)
);

CREATE TABLE customer_products (
  id              INT AUTO_INCREMENT PRIMARY KEY,
  msisdn          VARCHAR(12) NOT NULL,
  product_id      VARCHAR(30) NOT NULL,
  start_date      DATE NOT NULL,
  end_date        DATE,
  auto_renew      TINYINT DEFAULT 1,
  status          VARCHAR(10) DEFAULT 'ACTIVE',
  FOREIGN KEY (msisdn) REFERENCES subscriptions(msisdn),
  FOREIGN KEY (product_id) REFERENCES products(product_id)
);

CREATE TABLE balances (
  msisdn          VARCHAR(12) PRIMARY KEY,
  main_balance    DECIMAL(10,3) NOT NULL DEFAULT 0,
  currency        CHAR(3) DEFAULT 'OMR',
  expiry_date     DATE,
  payg_blocked    TINYINT DEFAULT 0,
  FOREIGN KEY (msisdn) REFERENCES subscriptions(msisdn)
);

CREATE TABLE balance_buckets (
  id              INT AUTO_INCREMENT PRIMARY KEY,
  msisdn          VARCHAR(12) NOT NULL,
  bucket_type     VARCHAR(10) NOT NULL,                  -- DATA, SOCIAL, VOICE, SMS
  total           DECIMAL(12,2) NOT NULL,
  used            DECIMAL(12,2) NOT NULL DEFAULT 0,
  unit            VARCHAR(5) NOT NULL,                   -- MB, MIN, SMS
  expiry_date     DATE,
  FOREIGN KEY (msisdn) REFERENCES subscriptions(msisdn)
);

CREATE TABLE number_pool (
  msisdn          VARCHAR(12) PRIMARY KEY,
  category        VARCHAR(10) DEFAULT 'NORMAL',          -- NORMAL, SILVER, GOLD, PLATINUM
  price           DECIMAL(10,3) DEFAULT 0,
  status          VARCHAR(12) DEFAULT 'AVAILABLE',       -- AVAILABLE, RESERVED, ASSIGNED
  reserved_by     VARCHAR(40),
  reserved_until  DATETIME
);

CREATE TABLE operator_prefixes (
  prefix          VARCHAR(6) PRIMARY KEY,
  operator        VARCHAR(20) NOT NULL                   -- OOREDOO, OTHER
);

CREATE TABLE bills (
  bill_id         VARCHAR(20) PRIMARY KEY,
  account_number  VARCHAR(20) NOT NULL,
  bill_date       DATE NOT NULL,
  due_date        DATE NOT NULL,
  amount          DECIMAL(10,3) NOT NULL,
  outstanding     DECIMAL(10,3) NOT NULL,
  status          VARCHAR(10) DEFAULT 'UNPAID',          -- PAID, UNPAID, PARTIAL
  bill_type       VARCHAR(10) DEFAULT 'REGULAR',         -- REGULAR, INTERIM
  FOREIGN KEY (account_number) REFERENCES billing_accounts(account_number)
);

CREATE TABLE payments (
  payment_id      VARCHAR(20) PRIMARY KEY,
  account_number  VARCHAR(20),
  msisdn          VARCHAR(12),
  amount          DECIMAL(10,3) NOT NULL,
  method          VARCHAR(20),                           -- CARD, WALLET, VOUCHER, CASH
  channel         VARCHAR(20),
  reference       VARCHAR(40),
  paid_at         DATETIME NOT NULL
);

CREATE TABLE direct_debits (
  dd_id           VARCHAR(20) PRIMARY KEY,
  account_number  VARCHAR(20) NOT NULL,
  card_masked     VARCHAR(25),
  debit_day       TINYINT NOT NULL,
  amount_limit    DECIMAL(10,3) NOT NULL,
  status          VARCHAR(12) DEFAULT 'ACTIVE',          -- ACTIVE, CANCELLED
  cancel_reason   VARCHAR(10),
  FOREIGN KEY (account_number) REFERENCES billing_accounts(account_number)
);

CREATE TABLE unsubscribe_reasons (
  code            VARCHAR(10) PRIMARY KEY,
  reason_en       VARCHAR(120) NOT NULL,
  reason_ar       VARCHAR(120)
);

CREATE TABLE vouchers (
  pin             VARCHAR(16) PRIMARY KEY,
  amount          DECIMAL(10,3) NOT NULL,
  status          VARCHAR(10) DEFAULT 'NEW',             -- NEW, USED, EXPIRED
  used_by         VARCHAR(12),
  used_at         DATETIME
);

CREATE TABLE recharges (
  id              INT AUTO_INCREMENT PRIMARY KEY,
  msisdn          VARCHAR(12) NOT NULL,
  amount          DECIMAL(10,3) NOT NULL,
  method          VARCHAR(10) NOT NULL,                  -- VOUCHER, CARD
  voucher_pin     VARCHAR(16),
  recharged_at    DATETIME NOT NULL
);

CREATE TABLE usage_records (
  id              INT AUTO_INCREMENT PRIMARY KEY,
  msisdn          VARCHAR(12) NOT NULL,
  usage_type      VARCHAR(6) NOT NULL,                   -- DATA, VOICE, SMS
  destination     VARCHAR(30),
  quantity        DECIMAL(12,2) NOT NULL,
  unit            VARCHAR(5) NOT NULL,
  charge          DECIMAL(10,3) DEFAULT 0,
  started_at      DATETIME NOT NULL
);

CREATE TABLE purchases (
  id              INT AUTO_INCREMENT PRIMARY KEY,
  msisdn          VARCHAR(12) NOT NULL,
  product_id      VARCHAR(30) NOT NULL,
  amount          DECIMAL(10,3) NOT NULL,
  channel         VARCHAR(20),
  purchased_at    DATETIME NOT NULL
);

CREATE TABLE tickets (
  ticket_id       VARCHAR(20) PRIMARY KEY,
  msisdn          VARCHAR(12) NOT NULL,
  category        VARCHAR(40),
  description     VARCHAR(255),
  status          VARCHAR(20) DEFAULT 'OPEN',            -- OPEN, IN_PROGRESS, RESOLVED, CLOSED
  created_at      DATETIME NOT NULL,
  updated_at      DATETIME NOT NULL
);

CREATE TABLE agreements (
  id              INT AUTO_INCREMENT PRIMARY KEY,
  msisdn          VARCHAR(12) NOT NULL,
  spec_name       VARCHAR(80) NOT NULL,
  commitment_months INT NOT NULL,
  start_date      DATE NOT NULL,
  end_date        DATE NOT NULL,
  early_exit_fee  DECIMAL(10,3) DEFAULT 0
);

CREATE TABLE loyalty_members (
  msisdn          VARCHAR(12) PRIMARY KEY,
  program         VARCHAR(20) DEFAULT 'NOJOOM',
  tier            VARCHAR(10) DEFAULT 'BLUE',
  points          INT NOT NULL DEFAULT 0,
  status          VARCHAR(10) DEFAULT 'ACTIVE',
  enrolled_at     DATETIME NOT NULL
);

CREATE TABLE loyalty_offers (
  offer_id        VARCHAR(20) PRIMARY KEY,
  name            VARCHAR(80) NOT NULL,
  points_required INT NOT NULL,
  reward_type     VARCHAR(10) NOT NULL,                  -- DATA, VOICE, VOUCHER, CREDIT
  reward_value    VARCHAR(30) NOT NULL,
  min_tier        VARCHAR(10) DEFAULT 'BLUE',
  status          VARCHAR(10) DEFAULT 'ACTIVE'
);

CREATE TABLE loyalty_transactions (
  id              INT AUTO_INCREMENT PRIMARY KEY,
  msisdn          VARCHAR(12) NOT NULL,
  txn_type        VARCHAR(10) NOT NULL,                  -- EARN, REDEEM, EXPIRE
  points          INT NOT NULL,
  description     VARCHAR(120),
  created_at      DATETIME NOT NULL
);

CREATE TABLE technology_coverage (
  id              INT AUTO_INCREMENT PRIMARY KEY,
  area_name       VARCHAR(60),
  lat_min DECIMAL(9,6), lat_max DECIMAL(9,6), lng_min DECIMAL(9,6), lng_max DECIMAL(9,6),
  technology      VARCHAR(10) NOT NULL,                  -- FTTH, 5G_FWA, 4G_FWA
  max_speed_mbps  INT
);

CREATE TABLE credit_rules (
  credit_class    VARCHAR(20) PRIMARY KEY,
  max_limit       DECIMAL(10,3) NOT NULL,
  docs_required   VARCHAR(120)
);

CREATE TABLE documents (
  id              INT AUTO_INCREMENT PRIMARY KEY,
  customer_id     VARCHAR(20),
  doc_type        VARCHAR(30) NOT NULL,
  file_name       VARCHAR(120) NOT NULL,
  uploaded_at     DATETIME NOT NULL
);

CREATE TABLE orders (
  order_req_number VARCHAR(20) PRIMARY KEY,
  customer_id     VARCHAR(20),
  msisdn          VARCHAR(12),
  activity_name   VARCHAR(60) NOT NULL,
  status          VARCHAR(20) DEFAULT 'SUBMITTED',
  payload         JSON,
  created_at      DATETIME NOT NULL
);

CREATE TABLE api_audit (
  id              BIGINT AUTO_INCREMENT PRIMARY KEY,
  transaction_id  VARCHAR(40),
  operation       VARCHAR(60),
  activity_name   VARCHAR(60),
  http_status     INT,
  result_code     VARCHAR(10),
  created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
