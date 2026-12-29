/* SPDX-License-Identifier: MIT.
 * LINK-TIME ONLY. Never install this stub. It records the pre-2.34 provider
 * (libdl.so.2) for dlsym@GLIBC_2.2.5 when building with a newer glibc.
 * The target must load its own real system libdl.so.2.
 */
void *dlsym(void *handle, const char *symbol) {
    (void)handle; (void)symbol; return (void *)0;
}
