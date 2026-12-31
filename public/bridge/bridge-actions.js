// The actions this site shares with other agent sites, through its action bridge.
// Reads only, about the demo house only (invented data), for every site ("*"), because they hold nothing
// that the public page does not show. This file and what it imports never open a home's store:
// src/agent/entry.ts imports neither the store, the circle nor the app, and a test checks that.
import { registerBridgeActions } from "../agent/actions.js";

export const registerActions = registerBridgeActions;
