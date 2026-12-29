/* SPDX-License-Identifier: MIT.
 * The x86-64 startup ABI is unchanged; avoid the build host's GLIBC_2.34 tag.
 */
typedef int (*eb_main)(int,char **,char **);
extern int eb_old_start(eb_main,int,char **,void (*)(void),void (*)(void),void (*)(void),void *);
__asm__(".symver eb_old_start,__libc_start_main@GLIBC_2.2.5");
int __wrap___libc_start_main(eb_main main_fn,int argc,char **argv,void (*init)(void),
                           void (*fini)(void),void (*rtld_fini)(void),void *stack) {
    return eb_old_start(main_fn,argc,argv,init,fini,rtld_fini,stack);
}
