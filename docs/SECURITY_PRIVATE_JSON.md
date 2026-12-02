# Single-user JSON file permissions

On POSIX systems, the shared JSON store creates/sets `.data` to0700 and managed
JSON files to0600 before reading or writing their contents. Legacy files are
protected on their next managed access without rewriting their contents on
read. This applies to tokens, settings and the other JSON files handled by
`src/lib/shared/store.ts`; formats and values are unchanged.

Managed POSIX paths must be a real directory and singly linked regular file. Symlink
directories/files and multiply linked files are refused before chmod, read, overwrite or logout deletion,
so the permission repair does not change unrelated targets. Missing/corrupt
reads retain their existing empty-state fallback; writes fail rather than
silently proceeding without the required permissions. Missing-token logout
remains harmless. Use a normal directory or volume mount for `.data`, not a
symbolic link. Single-user ownership/write access is required.

Windows mode bits are not its access-control boundary: existing Windows ACLs
remain responsible for protection. This patch does not change Windows ACLs,
keys/tokens, stored schedules, API settings or the configured posting mode.

This is filesystem access control, not encryption or protection from the same
user/root/administrators. Untouched legacy files are not individually chmodded
until managed access, although a protected parent restricts traversal. Media,
models and other code that writes `.data` directly are outside this helper's
file-mode policy. Existing copies, backups and concurrent
same-user tampering are outside this boundary. The existing in-place write and
last-writer behavior remains; atomic replacement/locking was not added.

Tests use synthetic temporary files, permissive umask and real POSIX metadata,
including legacy access and symlink target preservation. No real credentials,
provider calls, model downloads or application schedules are used.
