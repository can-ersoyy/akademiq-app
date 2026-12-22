-- Errors that stopped the app on a device: only the message and the browser, no content.
CREATE TABLE oops (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, text TEXT NOT NULL, agent TEXT NOT NULL);
