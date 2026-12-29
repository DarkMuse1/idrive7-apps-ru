/* SPDX-License-Identifier: MIT; Easy Bimmer compatibility extension, 2026. */
#include "discovery.h"
#include <string.h>
int main(int argc, char **argv) {
    uint32_t uid=0; int resolve=argc==3 && !strcmp(argv[1],"resolve");
    int storage=argc==2 && !strcmp(argv[1],"list-storage");
    if ((!resolve && !storage && !(argc==2 && !strcmp(argv[1],"list"))) ||
        (resolve && eb_parse_uid(argv[2],&uid)<0)) {
        fputs("Usage: recorder-discovery list | list-storage | resolve UID\n",stderr); return 2;
    }
    struct eb_records records;
    if (eb_discover(&records)<0) { fputs("Recorder discovery failed\n",stderr); return 2; }
    int status=0;
    if (resolve) {
        const struct eb_record *record=eb_resolve(&records,uid);
        if (record) puts(record->registry_file);
        else status=1;
    } else eb_print_records(stdout,&records,storage);
    if (ferror(stdout)) status=2;
    eb_records_free(&records); return status;
}
