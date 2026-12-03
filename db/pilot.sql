CREATE TABLE IF NOT EXISTS pilot_events (
  tenant TEXT NOT NULL, id TEXT NOT NULL, customer TEXT NOT NULL, type TEXT NOT NULL,
  occurred INTEGER NOT NULL, received INTEGER NOT NULL, payload TEXT NOT NULL,
  PRIMARY KEY (tenant,id)
);
CREATE INDEX IF NOT EXISTS pilot_events_customer ON pilot_events(tenant,customer,occurred,id);
CREATE TABLE IF NOT EXISTS pilot_enrollment (
  tenant TEXT NOT NULL, customer TEXT NOT NULL, arm TEXT NOT NULL CHECK(arm IN ('treatment','holdout')),
  enrolled INTEGER NOT NULL, ends INTEGER NOT NULL, due INTEGER NOT NULL,
  state TEXT NOT NULL, reason TEXT, offer TEXT, cost INTEGER NOT NULL DEFAULT 0, acted INTEGER,
  modeled_net INTEGER NOT NULL DEFAULT 0, baseline_net INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant,customer)
);
CREATE INDEX IF NOT EXISTS pilot_due ON pilot_enrollment(tenant,state,due);
CREATE TABLE IF NOT EXISTS pilot_contacts (
  tenant TEXT NOT NULL, customer TEXT NOT NULL, id TEXT NOT NULL, occurred INTEGER NOT NULL,
  PRIMARY KEY (tenant,customer,id)
);
CREATE INDEX IF NOT EXISTS pilot_contacts_clock ON pilot_contacts(tenant,customer,occurred);
