#define _GNU_SOURCE 1
#define _DARWIN_C_SOURCE 1
#define _FILE_OFFSET_BITS 64

#include <sys/types.h>
#include <sys/stat.h>
#include <dirent.h>
#include <fcntl.h>
#include <unistd.h>
#include <errno.h>
#include <inttypes.h>
#include <limits.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#if defined(__linux__)
#include <linux/magic.h>
#include <linux/openat2.h>
#include <sys/syscall.h>
#include <sys/vfs.h>
#elif defined(__APPLE__)
#include <sys/mount.h>
#else
#error Unsupported POSIX platform
#endif

#define MAX_PATH_BYTES 4096u
#define MAX_ENTRIES 4096u
#define MAX_READ_BYTES 65536u
#define MAX_HASH_BYTES (64u * 1024u * 1024u)
#define MAX_SAFE_INTEGER UINT64_C(9007199254740991)
#define READ_FLAGS (O_RDONLY | O_CLOEXEC | O_NONBLOCK | O_NOFOLLOW)

static void fail(const char *code) {
  fprintf(stderr, "%s\n", code);
  exit(1);
}

static void close_checked(int fd) {
  if (close(fd) != 0) fail("BUSINESS_FILE_READ_FAILED");
}

static void open_failed(void) {
  if (errno == ENOSYS) fail("BUSINESS_FILE_READ_UNSUPPORTED");
  if (errno == EACCES || errno == EPERM) fail("BUSINESS_FILE_ACCESS_DENIED");
  if (errno == ENOENT) fail("BUSINESS_PATH_NOT_FOUND");
  if (errno == ENOTDIR) fail("BUSINESS_NOT_DIRECTORY");
  if (errno == EAGAIN) fail("BUSINESS_FILE_CHANGED");
  if (errno == ELOOP || errno == EXDEV)
    fail("BUSINESS_FILE_READ_PATH_DENIED");
  fail("BUSINESS_FILE_READ_FAILED");
}

static int valid_utf8(const unsigned char *text) {
  while (*text != 0) {
    unsigned char first = *text++;
    if (first < 0x80) continue;
    unsigned count;
    unsigned char low = 0x80, high = 0xbf;
    if (first >= 0xc2 && first <= 0xdf) count = 1;
    else if (first >= 0xe0 && first <= 0xef) {
      count = 2;
      if (first == 0xe0) low = 0xa0;
      if (first == 0xed) high = 0x9f;
    } else if (first >= 0xf0 && first <= 0xf4) {
      count = 3;
      if (first == 0xf0) low = 0x90;
      if (first == 0xf4) high = 0x8f;
    } else return 0;
    if (*text < low || *text > high) return 0;
    text++;
    while (--count != 0) {
      if (*text < 0x80 || *text > 0xbf) return 0;
      text++;
    }
  }
  return 1;
}

static int git_component(const char *part, size_t length) {
  return length == 4 && part[0] == '.' &&
    (part[1] == 'g' || part[1] == 'G') &&
    (part[2] == 'i' || part[2] == 'I') &&
    (part[3] == 't' || part[3] == 'T');
}

static int ascii_equal(const char *part, size_t length, const char *word) {
  if (length != strlen(word)) return 0;
  for (size_t i = 0; i < length; i++) {
    unsigned char byte = (unsigned char)part[i];
    if (byte >= 'a' && byte <= 'z') byte = (unsigned char)(byte - 'a' + 'A');
    if (byte != (unsigned char)word[i]) return 0;
  }
  return 1;
}

static int reserved_device(const char *part, size_t length) {
  size_t stem = 0;
  while (stem < length && part[stem] != '.') stem++;
  if (ascii_equal(part, stem, "CON") || ascii_equal(part, stem, "PRN") ||
      ascii_equal(part, stem, "AUX") || ascii_equal(part, stem, "NUL") ||
      ascii_equal(part, stem, "CONIN$") || ascii_equal(part, stem, "CONOUT$") ||
      ascii_equal(part, stem, "CLOCK$")) return 1;
  if ((stem == 4 || stem == 5) &&
      (ascii_equal(part, 3, "COM") || ascii_equal(part, 3, "LPT"))) {
    if (stem == 4 && part[3] >= '1' && part[3] <= '9') return 1;
    if (stem == 5 && (unsigned char)part[3] == 0xc2 &&
        ((unsigned char)part[4] == 0xb9 || (unsigned char)part[4] == 0xb2 ||
         (unsigned char)part[4] == 0xb3)) return 1;
  }
  return 0;
}

static void validate_path(const char *path, int absolute, int allow_empty) {
  size_t length = strlen(path);
  if (length > MAX_PATH_BYTES || !valid_utf8((const unsigned char *)path))
    fail("BUSINESS_RELATIVE_PATH_INVALID");
  if (length == 0) {
    if (allow_empty) return;
    fail("BUSINESS_RELATIVE_PATH_INVALID");
  }
  if ((absolute && (path[0] != '/' || length == 1)) || (!absolute && path[0] == '/'))
    fail("BUSINESS_RELATIVE_PATH_INVALID");
  const char *part = path + (absolute ? 1 : 0);
  for (const char *at = part;; at++) {
    unsigned char byte = (unsigned char)*at;
    if (byte == '\\' || (byte != 0 && (byte < 0x20 || byte == 0x7f)))
      fail("BUSINESS_RELATIVE_PATH_INVALID");
    if (!absolute && byte != 0 && strchr("<>:\"|?*", byte) != NULL)
      fail("BUSINESS_RELATIVE_PATH_INVALID");
    if (byte != '/' && byte != 0) continue;
    size_t count = (size_t)(at - part);
    if (count == 0 || count > NAME_MAX || (count == 1 && part[0] == '.') ||
        (count == 2 && part[0] == '.' && part[1] == '.'))
      fail("BUSINESS_RELATIVE_PATH_INVALID");
    if (git_component(part, count)) fail("BUSINESS_GIT_PATH_DENIED");
    if (!absolute && (part[count - 1] == '.' || part[count - 1] == ' ' || reserved_device(part, count)))
      fail("BUSINESS_RELATIVE_PATH_INVALID");
    if (byte == 0) return;
    part = at + 1;
  }
}

static uint64_t decimal(const char *text) {
  if (text[0] == 0 || (text[0] == '0' && text[1] != 0))
    fail("BUSINESS_FILE_READ_INPUT_INVALID");
  uint64_t value = 0;
  for (const unsigned char *at = (const unsigned char *)text; *at != 0; at++) {
    if (*at < '0' || *at > '9' || value > (MAX_SAFE_INTEGER - (*at - '0')) / 10)
      fail("BUSINESS_FILE_READ_INPUT_INVALID");
    value = value * 10 + (*at - '0');
  }
  return value;
}

/* The approved absolute root is opened component by component from '/'. */
static int open_root(const char *root) {
  int fd = open("/", READ_FLAGS | O_DIRECTORY);
  if (fd < 0) open_failed();
  char copy[MAX_PATH_BYTES + 1];
  memcpy(copy, root, strlen(root) + 1);
  char *save = NULL;
  for (char *part = strtok_r(copy + 1, "/", &save); part != NULL; part = strtok_r(NULL, "/", &save)) {
    int child = openat(fd, part, READ_FLAGS | O_DIRECTORY);
    if (child < 0) open_failed();
    close_checked(fd);
    fd = child;
  }
  return fd;
}

static void require_supported_root(int fd) {
  struct statfs filesystem;
  if (fstatfs(fd, &filesystem) != 0) fail("BUSINESS_FILE_READ_FAILED");
#if defined(__linux__)
  /* Only this narrow local-filesystem set is admitted. These kernel magic
     values do not establish support or test coverage for every filesystem. */
  switch ((unsigned long)filesystem.f_type) {
    case EXT4_SUPER_MAGIC:
    case XFS_SUPER_MAGIC:
    case BTRFS_SUPER_MAGIC:
    case TMPFS_MAGIC:
    case OVERLAYFS_SUPER_MAGIC:
      return;
    default:
      fail("BUSINESS_FILE_READ_UNSUPPORTED");
  }
#else
  if (strcmp(filesystem.f_fstypename, "apfs") != 0 && strcmp(filesystem.f_fstypename, "hfs") != 0)
    fail("BUSINESS_FILE_READ_UNSUPPORTED");
#endif
}

static int open_target(int root_fd, const char *relative, int directory) {
  int flags = READ_FLAGS | (directory ? O_DIRECTORY : 0);
#if defined(__linux__)
  struct open_how how;
  memset(&how, 0, sizeof(how));
  how.flags = (uint64_t)flags;
  how.resolve = RESOLVE_BENEATH | RESOLVE_NO_SYMLINKS | RESOLVE_NO_MAGICLINKS | RESOLVE_NO_XDEV;
  int fd = (int)syscall(SYS_openat2, root_fd, relative[0] == 0 ? "." : relative, &how, sizeof(how));
  if (fd < 0) open_failed();
  return fd;
#else
  /* Darwin's documented openat/O_NOFOLLOW walk is descriptor based, but does
     not claim Linux openat2's whole-path concurrent namespace guarantee. */
  struct stat root_metadata;
  if (fstat(root_fd, &root_metadata) != 0) fail("BUSINESS_FILE_READ_FAILED");
  int fd = fcntl(root_fd, F_DUPFD_CLOEXEC, 0);
  if (fd < 0) open_failed();
  if (relative[0] == 0) return fd;
  char copy[MAX_PATH_BYTES + 1];
  memcpy(copy, relative, strlen(relative) + 1);
  char *save = NULL, *part = strtok_r(copy, "/", &save);
  while (part != NULL) {
    char *next = strtok_r(NULL, "/", &save);
    int child = openat(fd, part, next == NULL ? flags : (READ_FLAGS | O_DIRECTORY));
    if (child < 0) open_failed();
    struct stat child_metadata;
    if (fstat(child, &child_metadata) != 0) fail("BUSINESS_FILE_READ_FAILED");
    if (child_metadata.st_dev != root_metadata.st_dev) fail("BUSINESS_FILE_READ_UNSUPPORTED");
    close_checked(fd);
    fd = child;
    part = next;
  }
  return fd;
#endif
}

static struct timespec modified_time(const struct stat *value) {
#if defined(__APPLE__)
  return value->st_mtimespec;
#else
  return value->st_mtim;
#endif
}

static struct timespec changed_time(const struct stat *value) {
#if defined(__APPLE__)
  return value->st_ctimespec;
#else
  return value->st_ctim;
#endif
}

static int same_time(struct timespec first, struct timespec second) {
  return first.tv_sec == second.tv_sec && first.tv_nsec == second.tv_nsec;
}

static void verify_unchanged(int fd, const struct stat *before) {
  struct stat after;
  if (fstat(fd, &after) != 0) fail("BUSINESS_FILE_READ_FAILED");
  if (before->st_dev != after.st_dev || before->st_ino != after.st_ino ||
      before->st_size != after.st_size || before->st_mode != after.st_mode ||
      before->st_nlink != after.st_nlink ||
      !same_time(modified_time(before), modified_time(&after)) ||
      !same_time(changed_time(before), changed_time(&after)))
    fail("BUSINESS_FILE_CHANGED");
}

static uint64_t file_size(const struct stat *value) {
  if (value->st_size < 0 || (uintmax_t)value->st_size > MAX_SAFE_INTEGER)
    fail("BUSINESS_FILE_SIZE_LIMIT");
  return (uint64_t)value->st_size;
}

static int64_t modified_ms(const struct stat *value) {
  struct timespec time = modified_time(value);
  if (time.tv_sec > (int64_t)(MAX_SAFE_INTEGER / 1000) ||
      time.tv_sec < -(int64_t)(MAX_SAFE_INTEGER / 1000) || time.tv_nsec < 0 || time.tv_nsec >= 1000000000)
    fail("BUSINESS_FILE_READ_UNSUPPORTED");
  int64_t result = (int64_t)time.tv_sec * 1000 + time.tv_nsec / 1000000;
  if (result > (int64_t)MAX_SAFE_INTEGER || result < -(int64_t)MAX_SAFE_INTEGER)
    fail("BUSINESS_FILE_READ_UNSUPPORTED");
  return result;
}

static void write_all(const void *buffer, size_t length) {
  const unsigned char *bytes = buffer;
  while (length != 0) {
    ssize_t written = write(STDOUT_FILENO, bytes, length);
    if (written < 0 && errno == EINTR) continue;
    if (written <= 0) fail("BUSINESS_FILE_READ_FAILED");
    bytes += (size_t)written;
    length -= (size_t)written;
  }
}

static void metadata(const char *operation, const struct stat *value, int with_bytes, uint64_t bytes) {
  char header[512], extra[64] = "";
  if (with_bytes) snprintf(extra, sizeof(extra), ",\"bytes\":%" PRIu64, bytes);
  int length = snprintf(header, sizeof(header),
    "{\"version\":1,\"operation\":\"%s\",\"kind\":\"%s\",\"size\":%" PRIu64
    ",\"modifiedAtMs\":%" PRId64 ",\"mode\":\"%o\"%s}\n",
    operation, S_ISDIR(value->st_mode) ? "directory" : "file", file_size(value), modified_ms(value),
    (unsigned)(value->st_mode & 0777), extra);
  if (length < 0 || (size_t)length >= sizeof(header)) fail("BUSINESS_FILE_READ_FAILED");
  write_all(header, (size_t)length);
}

struct entry { char name[NAME_MAX + 1]; const char *type; };
struct json_writer { char bytes[8192]; size_t used; };

static void json_flush(struct json_writer *writer) {
  write_all(writer->bytes, writer->used);
  writer->used = 0;
}

static void json_put(struct json_writer *writer, char value) {
  if (writer->used == sizeof(writer->bytes)) json_flush(writer);
  writer->bytes[writer->used++] = value;
}

static void json_text(struct json_writer *writer, const char *text) {
  for (const char *at = text; *at != 0; at++) json_put(writer, *at);
}

static void json_name(struct json_writer *writer, const char *name) {
  const char hex[] = "0123456789abcdef";
  json_put(writer, '"');
  for (const unsigned char *at = (const unsigned char *)name; *at != 0; at++) {
    if (*at == '"' || *at == '\\') { json_put(writer, '\\'); json_put(writer, (char)*at); }
    else if (*at < 0x20 || *at == 0x7f) {
      json_text(writer, "\\u00");json_put(writer, hex[*at >> 4]);json_put(writer, hex[*at & 15]);
    } else json_put(writer, (char)*at);
  }
  json_put(writer, '"');
}

static void list_directory(int fd, const struct stat *before) {
  struct entry *entries = calloc(MAX_ENTRIES, sizeof(*entries));
  if (entries == NULL) fail("BUSINESS_FILE_READ_FAILED");
  int scan_fd = fcntl(fd, F_DUPFD_CLOEXEC, 0);
  if (scan_fd < 0) open_failed();
  DIR *directory = fdopendir(scan_fd);
  if (directory == NULL) fail("BUSINESS_FILE_READ_FAILED");
  size_t count = 0;
  for (;;) {
    errno = 0;
    struct dirent *entry = readdir(directory);
    if (entry == NULL) {
      if (errno != 0) fail("BUSINESS_FILE_READ_FAILED");
      break;
    }
    if (strcmp(entry->d_name, ".") == 0 || strcmp(entry->d_name, "..") == 0) continue;
    if (count == MAX_ENTRIES) fail("BUSINESS_DIRECTORY_LIMIT");
    size_t length = strlen(entry->d_name);
    if (length > NAME_MAX || !valid_utf8((const unsigned char *)entry->d_name))
      fail("BUSINESS_FILE_READ_UNSUPPORTED");
    memcpy(entries[count].name, entry->d_name, length + 1);
    /* Directory-entry types do not open or traverse child targets. */
    entries[count].type = entry->d_type == DT_REG ? "file" : entry->d_type == DT_DIR ? "directory" :
      entry->d_type == DT_LNK ? "symlink" : "other";
    count++;
  }
  if (closedir(directory) != 0) fail("BUSINESS_FILE_READ_FAILED");
  verify_unchanged(fd, before);
  struct json_writer writer = {{0}, 0};
  json_text(&writer, "{\"version\":1,\"operation\":\"list\",\"entries\":[");
  for (size_t i = 0; i < count; i++) {
    if (i != 0) json_put(&writer, ',');
    json_text(&writer, "{\"name\":");json_name(&writer, entries[i].name);
    json_text(&writer, ",\"type\":\"");json_text(&writer, entries[i].type);json_text(&writer, "\"}");
  }
  json_text(&writer, "]}\n");json_flush(&writer);free(entries);
}

static void read_bytes(int fd, uint64_t offset, uint64_t length) {
  unsigned char buffer[MAX_READ_BYTES];
  while (length != 0) {
    size_t request = length > sizeof(buffer) ? sizeof(buffer) : (size_t)length;
    ssize_t received = pread(fd, buffer, request, (off_t)offset);
    if (received < 0 && errno == EINTR) continue;
    if (received < 0) fail("BUSINESS_FILE_READ_FAILED");
    if (received == 0) fail("BUSINESS_FILE_CHANGED");
    write_all(buffer, (size_t)received);
    offset += (uint64_t)received;
    length -= (uint64_t)received;
  }
}

int main(int argc, char **argv) {
  if (argc != 6) fail("BUSINESS_FILE_READ_INPUT_INVALID");
  const char *operation = argv[1], *root = argv[2], *relative = argv[3];
  int is_list = strcmp(operation, "list") == 0, is_stat = strcmp(operation, "stat") == 0;
  int is_read = strcmp(operation, "read") == 0, is_hash = strcmp(operation, "hash") == 0;
  if (!is_list && !is_stat && !is_read && !is_hash) fail("BUSINESS_FILE_READ_INPUT_INVALID");
  uint64_t offset = decimal(argv[4]), limit = decimal(argv[5]);
  if ((is_read && (limit == 0 || limit > MAX_READ_BYTES)) || (!is_read && (offset != 0 || limit != 0)))
    fail("BUSINESS_FILE_READ_INPUT_INVALID");
  validate_path(root, 1, 0);validate_path(relative, 0, is_list);
  if (signal(SIGPIPE, SIG_IGN) == SIG_ERR) fail("BUSINESS_FILE_READ_FAILED");
  int root_fd = open_root(root);
  require_supported_root(root_fd);
  int fd = open_target(root_fd, relative, is_list);
  close_checked(root_fd);
  struct stat before;
  if (fstat(fd, &before) != 0) fail("BUSINESS_FILE_READ_FAILED");
  if (is_list && !S_ISDIR(before.st_mode)) fail("BUSINESS_NOT_DIRECTORY");
  if ((!S_ISREG(before.st_mode) && !S_ISDIR(before.st_mode)) ||
      ((is_read || is_hash) && !S_ISREG(before.st_mode)))
    fail("BUSINESS_NOT_REGULAR_FILE");
  if (S_ISREG(before.st_mode) && before.st_nlink != 1) fail("BUSINESS_FILE_READ_UNSUPPORTED");
  if (is_list) list_directory(fd, &before);
  else if (is_stat) metadata(operation, &before, 0, 0);
  else {
    uint64_t size = file_size(&before), bytes;
    if (is_hash) {
      if (size > MAX_HASH_BYTES) fail("BUSINESS_FILE_SIZE_LIMIT");
      bytes = size;
    } else bytes = offset >= size ? 0 : (limit < size - offset ? limit : size - offset);
    metadata(operation, &before, 1, bytes);
    read_bytes(fd, offset, bytes);
  }
  verify_unchanged(fd, &before);close_checked(fd);
  return 0;
}
