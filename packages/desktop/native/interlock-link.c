// Single fixed-purpose Mac operation. No PATH search, subprocess or user-supplied
// destination. All namespace changes are relative to pinned directory handles.
#include <sys/stat.h>
#include <fcntl.h>
#include <errno.h>
#include <inttypes.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <limits.h>

#ifndef FIXTURE_BIN
#define FIXTURE_BIN "/usr/local/bin"
#define SYSTEM_RECEIPTS "/private/var/db/com.typeof.interlock.cli"
#define fault(name) 0
#else
#define fault(name) (getenv("FAULT") && !strcmp(getenv("FAULT"), name))
#endif

#define ENTRY "interlock"
#define TARGET FIXTURE_BIN "/" ENTRY
#define DIRECTORY (O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC | O_RDONLY)
#define RECORD_SIZE (2 * PATH_MAX + 8)

static int fail(const char *reason) {
    puts(reason);
    return 1;
}

static int permission(void) {
    return fail(errno == EPERM || errno == EACCES ? "permission" : "failed");
}

static int directory(const char *path, int create, mode_t mode) {
    char copy[PATH_MAX], *cursor = copy, *part;
    if (*path != '/' || strlcpy(copy, path, sizeof copy) >= sizeof copy) {
        errno = EINVAL;
        return -1;
    }
    int fd = open("/", DIRECTORY);
    while (fd >= 0 && (part = strsep(&cursor, "/"))) {
        if (!*part) continue;
        if (!strcmp(part, "..") || !strcmp(part, ".")) {
            close(fd);
            errno = EINVAL;
            return -1;
        }
        int next = openat(fd, part, DIRECTORY);
        if (next < 0 && create && errno == ENOENT &&
            mkdirat(fd, part, mode) == 0)
            next = openat(fd, part, DIRECTORY);
        struct stat info;
        if (next >= 0 && (fstat(next, &info) ||
            ((info.st_mode & S_IWOTH) && !(info.st_mode & S_ISVTX)))) {
            close(next);
            close(fd);
            errno = EINVAL;
            return -1;
        }
        int saved = errno;
        close(fd);
        errno = saved;
        fd = next;
    }
    return fd;
}

static void identity(struct stat *s, char *key) {
    snprintf(key, 96, "%u-%llu-%lld", (unsigned)s->st_dev,
             (unsigned long long)s->st_ino,
             (long long)s->st_birthtimespec.tv_sec * 1000000000LL +
             s->st_birthtimespec.tv_nsec);
}

static int matches(int fd, const char *name, const char *expected,
                   const char *dest) {
    struct stat s;
    char key[96], buffer[PATH_MAX];
    if (fstatat(fd, name, &s, AT_SYMLINK_NOFOLLOW)) return 0;
    identity(&s, key);
    if (!S_ISLNK(s.st_mode) || strcmp(key, expected)) return 0;
    ssize_t count = readlinkat(fd, name, buffer, sizeof buffer);
    return count >= 0 && (size_t)count == strlen(dest) &&
           !memcmp(buffer, dest, count);
}

static int valid_launcher(const char *path) {
    struct stat s;
    return *path == '/' && !lstat(path, &s) && S_ISREG(s.st_mode) &&
           !access(path, X_OK);
}

static int owned(int receipts, const char *key, const char *old,
                 const char *launcher) {
    if (!strcmp(old, launcher) && valid_launcher(launcher)) return 1;
    if (*old != '/' && !strchr(old, '/')) return 0;
    if (*old != '/') {
        char full[PATH_MAX];
        if (strstr(old, "..") ||
            snprintf(full, sizeof full, "%s/%s", FIXTURE_BIN, old) >= PATH_MAX)
            return 0;
        return !strcmp(full, launcher);
    }
    struct stat s;
    if (!lstat(old, &s) || errno != ENOENT || receipts < 0) return 0;
    int fd = openat(receipts, key, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
    if (fd < 0) return 0;
    char buffer[RECORD_SIZE], expected[RECORD_SIZE];
    int n = snprintf(expected, sizeof expected, "%s\n%s", TARGET, old);
    int ok = !fstat(fd, &s) && S_ISREG(s.st_mode) && s.st_uid == geteuid() &&
             !(s.st_mode & 022) && n > 0 && n < RECORD_SIZE &&
             read(fd, buffer, sizeof buffer) == n && !memcmp(expected, buffer, n);
    close(fd);
    return ok;
}

static int record(int receipts, const char *key, const char *launcher) {
    char value[RECORD_SIZE];
    int n = snprintf(value, sizeof value, "%s\n%s", TARGET, launcher);
    if (n < 0 || n >= RECORD_SIZE) return 0;
    // The new inode is private until its entire receipt is durable.
    int fd = openat(receipts, key, O_CREAT | O_EXCL | O_WRONLY | O_NOFOLLOW, 0644);
    if (fd < 0) return 0;
    int ok = write(fd, value, n) == n && fsync(fd) == 0;
    close(fd);
    if (!ok) unlinkat(receipts, key, 0);
    return ok;
}

static int clean_stage(int bin, const char *stage, int tmp) {
    struct stat pinned, named;
    if (fstat(tmp, &pinned) || fstatat(bin, stage, &named, AT_SYMLINK_NOFOLLOW) ||
        pinned.st_dev != named.st_dev || pinned.st_ino != named.st_ino) return -1;
    return unlinkat(bin, stage, AT_REMOVEDIR);
}

int main(int argc, char **argv) {
    if (argc != 7) return fail("invalid");
    const char *action = argv[1], *parent = argv[2], *key = argv[3],
               *old = argv[4], *launcher = argv[5];
    int install = !strcmp(action, "install"), repair = !strcmp(action, "repair"),
        remove = !strcmp(action, "remove");
    if (!(install || repair || remove) || !*key ||
        (install ? strcmp(key, "missing") : strspn(key, "0123456789-") != strlen(key)))
        return fail("invalid");
    if (!remove && !valid_launcher(launcher)) return fail("launcher");
    umask(022);
    int bin = directory(FIXTURE_BIN, 0, 0);
    if (!strcmp(parent, "missing")) {
        if (!install || bin >= 0 || errno != ENOENT) return fail("changed");
        bin = directory(FIXTURE_BIN, 1, 0755);
    }
    if (bin < 0) return permission();
    struct stat s;
    char actual[96], fresh[96] = "missing";
    if (fstat(bin, &s)) return fail("failed");
    identity(&s, actual);
    if (strcmp(parent, "missing") && strcmp(parent, actual)) return fail("changed");
    if (install && (!fstatat(bin, ENTRY, &s, AT_SYMLINK_NOFOLLOW) || errno != ENOENT))
        return fail("changed");
    if (!install && !matches(bin, ENTRY, key, old)) return fail("changed");

    // An administrator-owned receipt must be checked and retired by its owner,
    // even if the user can now write to the parent directory.
    if (!install && geteuid() && !fstatat(bin, ENTRY, &s, AT_SYMLINK_NOFOLLOW) &&
        s.st_uid == 0 && strcmp(old, launcher))
        return fail("permission");

    const char *store = geteuid() == 0 ? SYSTEM_RECEIPTS : argv[6];
    int receipts = directory(store, !remove, geteuid() ? 0700 : 0755);
    if (receipts < 0 && (!remove || errno != ENOENT)) return permission();
    if (receipts >= 0 && (fstat(receipts, &s) || s.st_uid != geteuid() || (s.st_mode & 022)))
        return fail("unsafe");
    if (!install && !owned(receipts, key, old, launcher)) return fail("changed");
    if (repair && !strcmp(old, launcher)) return fail("changed");

    char stage[64];
    snprintf(stage, sizeof stage, ".interlock-link-%u", geteuid());
    if (mkdirat(bin, stage, 0700)) return permission();
    int tmp = openat(bin, stage, DIRECTORY);
    if (tmp < 0 || fstat(tmp, &s) || s.st_uid != geteuid() || (s.st_mode & 077))
        return fail("recovery");
    const char *error = "failed";
    int staged = 0, recorded = 0;
    if (!remove) {
        if (symlinkat(launcher, tmp, "link") ||
            fstatat(tmp, "link", &s, AT_SYMLINK_NOFOLLOW)) goto cleanup;
        staged = 1;
        identity(&s, fresh);
        recorded = record(receipts, fresh, launcher);
        if (!recorded) goto cleanup;
    }
    error = "changed";
    int check = directory(FIXTURE_BIN, 0, 0);
    if (check < 0 || fstat(check, &s)) goto cleanup;
    char pinned[96];
    identity(&s, pinned);
    if (strcmp(actual, pinned) || (!remove && !valid_launcher(launcher)) ||
        (!install && (!matches(bin, ENTRY, key, old) ||
                      !owned(receipts, key, old, launcher)))) goto cleanup;

    if (install) {
        if (fault("arrival")) symlinkat("competitor", bin, ENTRY);
        if (renameatx_np(tmp, "link", bin, ENTRY, RENAME_EXCL)) goto cleanup;
    } else {
        if (fault("occupied")) symlinkat("occupied", tmp, "link");
        int result = repair ? renameatx_np(tmp, "link", bin, ENTRY, RENAME_SWAP)
                            : renameatx_np(bin, ENTRY, tmp, "link", RENAME_EXCL);
        if (result) {
            if (errno == EACCES || errno == EPERM) error = "permission";
            goto cleanup;
        }
        if (fault("collision")) symlinkat("arrival", bin, ENTRY);
        if (fault("after") || fault("collision") || !matches(tmp, "link", key, old) ||
            unlinkat(tmp, "link", 0)) {
            // Never replace an arrival at the public name during rollback.
            if (repair && (!matches(bin, ENTRY, fresh, launcher) ||
                           renameatx_np(bin, ENTRY, tmp, "undo", RENAME_EXCL) ||
                           !matches(tmp, "undo", fresh, launcher)))
                return fail("recovery");
            if (renameatx_np(tmp, "link", bin, ENTRY, RENAME_EXCL))
                return fail("recovery");
            if (repair) unlinkat(tmp, "undo", 0);
            staged = 0;
            goto cleanup;
        }
        if (receipts >= 0) unlinkat(receipts, key, 0);
    }
    clean_stage(bin, stage, tmp);
    printf("committed %s\n", fresh);
    return 0;

cleanup:
    if (recorded) unlinkat(receipts, fresh, 0);
    if (staged && matches(tmp, "link", fresh, launcher)) unlinkat(tmp, "link", 0);
    if (clean_stage(bin, stage, tmp)) return fail("recovery");
    return fail(error);
}
