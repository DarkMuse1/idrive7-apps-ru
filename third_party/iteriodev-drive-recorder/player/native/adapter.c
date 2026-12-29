/* SPDX-License-Identifier: MIT; Easy Bimmer compatibility extension, 2026.
 * Only the original player's canonical registration open is redirected.
 * SO_PEERCRED and the player's UID comparison remain real and unchanged.
 */
#define _GNU_SOURCE
#include "discovery.h"
#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <stdarg.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/socket.h>
#include <sys/syscall.h>
#include <unistd.h>

extern void *eb_old_dlsym(void *,const char *);
__asm__(".symver eb_old_dlsym,dlsym@GLIBC_2.2.5");
static int (*next_open)(const char *,int,...);
static int (*next_getsockopt)(int,int,int,void *,socklen_t *);
static uint64_t *peer_context;
static int active;

__attribute__((constructor)) static void activate(void) {
    /* The loader has already mapped this library. Never forward its preload
     * setting to an exec child, including inactive/failure paths. */
    unsetenv("LD_PRELOAD");
    *(void **)(&next_open)=eb_old_dlsym(RTLD_NEXT,"open");
    *(void **)(&next_getsockopt)=eb_old_dlsym(RTLD_NEXT,"getsockopt");
    char executable[PATH_MAX];
    ssize_t n=readlink("/proc/self/exe",executable,sizeof(executable)-1);
    if (n<=0 || (size_t)n>=sizeof(executable)-1) return;
    executable[n]=0; const char *name=strrchr(executable,'/');
    if (!name || strcmp(name+1,"mgu-drplay")) return;
    peer_context=mmap(NULL,sizeof(*peer_context),PROT_READ|PROT_WRITE,
                      MAP_ANONYMOUS|MAP_SHARED,-1,0);
    if (peer_context==MAP_FAILED) { peer_context=NULL; return; }
    __atomic_store_n(peer_context,0,__ATOMIC_RELEASE);
    active=1;
    /* A forked root helper keeps the mapping and hooks. Executed shell/USB
     * children must not inherit this compatibility adapter. */
}
int getsockopt(int fd,int level,int option,void *value,socklen_t *length) {
    int result=next_getsockopt?next_getsockopt(fd,level,option,value,length):
        (int)syscall(SYS_getsockopt,fd,level,option,value,length);
    int saved=errno;
    if (!result && active && level==SOL_SOCKET && option==SO_PEERCRED &&
        value && length && *length>=sizeof(struct ucred)) {
        struct ucred real_peer; memcpy(&real_peer,value,sizeof(real_peer));
        __atomic_store_n(peer_context,(UINT64_C(1)<<32)|(uint32_t)real_peer.uid,__ATOMIC_RELEASE);
    }
    errno=saved; return result;
}
static int passthrough(const char *name,int flags,mode_t mode) {
    return next_open?next_open(name,flags,mode):
        (int)syscall(SYS_openat,AT_FDCWD,name,flags,mode);
}
int open(const char *name,int flags,...) {
    mode_t mode=0;
    if ((flags&O_CREAT) || (flags&O_TMPFILE)==O_TMPFILE) {
        va_list args; va_start(args,flags); mode=(mode_t)va_arg(args,int); va_end(args);
    }
    if (!active || strcmp(name,EB_CANONICAL_REGISTRY) ||
        (flags&O_ACCMODE)!=O_RDONLY || (flags&(O_CREAT|O_TRUNC)) ||
        (flags&O_TMPFILE)==O_TMPFILE) return passthrough(name,flags,mode);
    struct eb_records records;
    if (eb_discover(&records)<0) return passthrough(name,flags,mode);
    const struct eb_record *selected=NULL;
    uint64_t peer=__atomic_load_n(peer_context,__ATOMIC_ACQUIRE);
    if (peer>>32) selected=eb_resolve(&records,(uint32_t)peer);
    else {
        for (size_t n=0;n<records.count;++n)
            if (!strcmp(records.items[n].registry_file,EB_CANONICAL_REGISTRY)) {
                selected=&records.items[n]; break;
            }
        if (!selected && records.count==1) selected=&records.items[0];
    }
    int result=passthrough(selected?selected->registry_file:name,flags,mode);
    int saved=errno; eb_records_free(&records); errno=saved; return result;
}
