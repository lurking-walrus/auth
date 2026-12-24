import * as schema from "../test-fixtures/app-schema";
import { APP_EXPLICITLY_PURGED } from "../test-fixtures/app-schema";
import { defineAccountPurgeSuite } from "./account-purge";

/** The coverage suite as an app registers it, over the fixture app's schema. */
defineAccountPurgeSuite({ schema, explicitlyPurged: APP_EXPLICITLY_PURGED });
