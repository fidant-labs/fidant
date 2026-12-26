# Planned: verified transfers

Not built. Designed in `docs/decisions/0001-e2e-tests-and-leak-model.md`, `0002-evidence-model.md`, `0003-audit-log.md` and `0004-one-store-dynamodb.md`:

- The recipient signs a receipt with BankID before they can open the file. The receipt text names the file, the one deliberate exception to "no file names on the server".
- The key is split. The server stores one half and releases it only after the receipt is signed.
- Events go to a tamper-evident, hash-chained audit log, anchored with RFC 3161 timestamps, with parties as HMAC references instead of names or personal identity numbers.

When it ships, `docs/how-fidant-works.md` and the files in `docs/how-fidant-works/` get the new mode, and so do the web pages that "Keeping this true" lists.
