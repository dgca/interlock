// macOS swaps two existing bundles in one filesystem operation, even across
// directories. On error (including different volumes) both stay in place.
#include <stdio.h>

int main(int argc, char **argv) {
  if (argc != 3) return 2;
  if (renamex_np(argv[1], argv[2], RENAME_SWAP) == 0) return 0;
  perror("Cannot exchange Interlock bundles");
  return 1;
}
