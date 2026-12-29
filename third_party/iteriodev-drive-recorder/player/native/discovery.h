/* SPDX-License-Identifier: MIT; Easy Bimmer compatibility extension, 2026. */
#ifndef EB_RECORDER_DISCOVERY_H
#define EB_RECORDER_DISCOVERY_H
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#define EB_CANONICAL_REGISTRY "/var/opt/public/oap/oap_12201/data/apps/oap-driverecorder-next.json"
struct eb_record {
    char *app_id, *registry_file, *home, *package_file;
    uint32_t uid, manager_uid;
    int storage_capable;
};
struct eb_records { struct eb_record *items; size_t count; };
int eb_discover(struct eb_records *out);
void eb_records_free(struct eb_records *records);
const struct eb_record *eb_resolve(const struct eb_records *records, uint32_t uid);
int eb_parse_uid(const char *text, uint32_t *uid);
void eb_print_records(FILE *stream, const struct eb_records *records, int storage_only);
#endif
