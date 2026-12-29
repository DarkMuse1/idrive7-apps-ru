/* SPDX-License-Identifier: MIT; Easy Bimmer compatibility extension, 2026.
 * Reads actual MainApp registrations and installed package metadata.
 * No registration is created, changed, or inferred from an application name.
 */
#define _GNU_SOURCE
#include "discovery.h"
#include <ctype.h>
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <unistd.h>

enum kind { OBJECT, ARRAY, STRING, NUMBER, LITERAL };
struct token { enum kind type; size_t start, end, next; };
struct json { char *s; size_t len, pos, count, cap; struct token *t; };
static void ws(struct json *j) {
    while (j->pos < j->len && strchr(" \r\n\t", j->s[j->pos])) ++j->pos;
}
static int hexval(char c) {
    if (c >= '0' && c <= '9') return c-'0';
    if (c >= 'a' && c <= 'f') return c-'a'+10;
    if (c >= 'A' && c <= 'F') return c-'A'+10;
    return -1;
}
static int value(struct json *j, unsigned depth) {
    size_t i, start; enum kind type; char c;
    ws(j);
    if (depth > 64 || j->pos == j->len) return -1;
    c=j->s[j->pos]; start=j->pos;
    type=c=='{'?OBJECT:c=='['?ARRAY:c=='"'?STRING:
         ((c>='0'&&c<='9')||c=='-')?NUMBER:LITERAL;
    if (j->count == j->cap) {
        size_t cap=j->cap?j->cap*2:64;
        struct token *t=realloc(j->t, cap*sizeof(*t));
        if (!t) return -1;
        j->t=t; j->cap=cap;
    }
    i=j->count++; j->t[i].type=type; j->t[i].start=start;
    if (type==OBJECT || type==ARRAY) {
        char end=type==OBJECT?'}':']'; ++j->pos; ws(j);
        if (j->pos<j->len && j->s[j->pos]==end) ++j->pos;
        else for (;;) {
            if (type==OBJECT) {
                if (j->pos==j->len || j->s[j->pos]!='"' || value(j,depth+1)<0) return -1;
                ws(j); if (j->pos==j->len || j->s[j->pos++]!=':') return -1;
            }
            if (value(j,depth+1)<0) return -1;
            ws(j); if (j->pos==j->len) return -1;
            c=j->s[j->pos++];
            if (c==end) break;
            if (c!=',') return -1;
            ws(j);
        }
    } else if (type==STRING) {
        ++j->pos;
        for (;;) {
            if (j->pos==j->len) return -1;
            c=j->s[j->pos++];
            if (c=='"') break;
            if ((unsigned char)c<32) return -1;
            if (c=='\\') {
                if (j->pos==j->len) return -1;
                c=j->s[j->pos++];
                if (c=='u') {
                    for (int n=0;n<4;++n)
                        if (j->pos==j->len || hexval(j->s[j->pos++])<0) return -1;
                } else if (!strchr("\"\\/bfnrt",c)) return -1;
            }
        }
    } else if (type==NUMBER) {
        if (c=='-') ++j->pos;
        if (j->pos==j->len) return -1;
        if (j->s[j->pos]=='0') ++j->pos;
        else {
            if (j->s[j->pos]<'1'||j->s[j->pos]>'9') return -1;
            while (j->pos<j->len && isdigit((unsigned char)j->s[j->pos])) ++j->pos;
        }
        if (j->pos<j->len && j->s[j->pos]=='.') {
            ++j->pos; size_t p=j->pos;
            while (j->pos<j->len && isdigit((unsigned char)j->s[j->pos])) ++j->pos;
            if (p==j->pos) return -1;
        }
        if (j->pos<j->len && strchr("eE",j->s[j->pos])) {
            ++j->pos; if (j->pos<j->len && strchr("+-",j->s[j->pos])) ++j->pos;
            size_t p=j->pos;
            while (j->pos<j->len && isdigit((unsigned char)j->s[j->pos])) ++j->pos;
            if (p==j->pos) return -1;
        }
    } else {
        const char *literal=c=='t'?"true":c=='f'?"false":c=='n'?"null":NULL;
        if (!literal || j->len-j->pos<strlen(literal) ||
            memcmp(j->s+j->pos,literal,strlen(literal))) return -1;
        j->pos+=strlen(literal);
    }
    j->t[i].end=j->pos; j->t[i].next=j->count; return (int)i;
}
static void json_free(struct json *j) { free(j->t); free(j->s); memset(j,0,sizeof(*j)); }
static int json_load(const char *path, struct json *j) {
    struct stat st; size_t got=0; int ok=-1;
    memset(j,0,sizeof(*j));
    int fd=(int)syscall(SYS_openat,AT_FDCWD,path,O_RDONLY|O_CLOEXEC|O_NOFOLLOW,0);
    if (fd<0) return -1;
    if (syscall(SYS_fstat,fd,&st)<0 || !S_ISREG(st.st_mode) ||
        st.st_size<=0 || st.st_size>4*1024*1024) goto done;
    j->len=(size_t)st.st_size; j->s=malloc(j->len+1);
    if (!j->s) goto done;
    while (got<j->len) {
        ssize_t n=read(fd,j->s+got,j->len-got);
        if (n<0 && errno==EINTR) continue;
        if (n<=0) goto done;
        got+=(size_t)n;
    }
    j->s[j->len]=0;
    if (value(j,0)!=0) goto done;
    ws(j); if (j->pos!=j->len) goto done;
    ok=0;
done:
    close(fd); if (ok<0) json_free(j); return ok;
}
static unsigned unicode4(const char *s) {
    unsigned n=0; for (int k=0;k<4;++k) n=(n<<4)|(unsigned)hexval(s[k]); return n;
}
static char *string_value(const struct json *j, int index) {
    if (index<0 || (size_t)index>=j->count || j->t[index].type!=STRING) return NULL;
    size_t p=j->t[index].start+1, end=j->t[index].end-1, n=0;
    char *s=malloc(end-p+1); if (!s) return NULL;
    while (p<end) {
        unsigned char c=(unsigned char)j->s[p++];
        if (c!='\\') { s[n++]=(char)c; continue; }
        c=(unsigned char)j->s[p++];
        if (c=='u') {
            unsigned u=unicode4(j->s+p); p+=4;
            if (u>=0xd800 && u<=0xdbff) {
                if (end-p<6 || j->s[p]!='\\' || j->s[p+1]!='u') goto bad;
                unsigned lo=unicode4(j->s+p+2); p+=6;
                if (lo<0xdc00 || lo>0xdfff) goto bad;
                u=0x10000+((u-0xd800)<<10)+(lo-0xdc00);
            } else if (u>=0xdc00 && u<=0xdfff) goto bad;
            if (!u) goto bad;
            if (u<0x80) s[n++]=(char)u;
            else if (u<0x800) { s[n++]=(char)(0xc0|(u>>6)); s[n++]=(char)(0x80|(u&63)); }
            else if (u<0x10000) {
                s[n++]=(char)(0xe0|(u>>12)); s[n++]=(char)(0x80|((u>>6)&63)); s[n++]=(char)(0x80|(u&63));
            } else {
                s[n++]=(char)(0xf0|(u>>18)); s[n++]=(char)(0x80|((u>>12)&63));
                s[n++]=(char)(0x80|((u>>6)&63)); s[n++]=(char)(0x80|(u&63));
            }
        } else {
            const char *from="\"\\/bfnrt", *to="\"\\/\b\f\n\r\t";
            s[n++]=to[strchr(from,(char)c)-from];
        }
    }
    s[n]=0; return s;
bad:
    free(s); return NULL;
}
static int field(const struct json *j, int obj, const char *key) {
    if (obj<0 || j->t[obj].type!=OBJECT) return -1;
    int found=-1;
    for (size_t k=(size_t)obj+1;k<j->t[obj].next;) {
        char *s=string_value(j,(int)k); size_t v=j->t[k].next;
        if (s && !strcmp(s,key)) found=(int)v;
        free(s); k=j->t[v].next;
    }
    return found;
}
static int equals(const struct json *j, int index, const char *expected) {
    char *s=string_value(j,index); int ok=s && !strcmp(s,expected); free(s); return ok;
}
int eb_parse_uid(const char *text, uint32_t *uid) {
    uint64_t n=0; if (!text || !*text) return -1;
    for (;*text;++text) {
        if (*text<'0'||*text>'9') return -1;
        n=n*10+(unsigned)(*text-'0'); if (n>=UINT32_MAX) return -1;
    }
    *uid=(uint32_t)n; return 0;
}
static int uid_value(const struct json *j, int index, uint32_t *uid) {
    if (index<0 || j->t[index].type!=NUMBER) return -1;
    size_t len=j->t[index].end-j->t[index].start;
    if (!len || len>10) return -1;
    char buf[11]; memcpy(buf,j->s+j->t[index].start,len); buf[len]=0;
    return eb_parse_uid(buf,uid);
}
static char *join(const char *a, const char *b) {
    size_t alen=strlen(a), blen=strlen(b), n=alen+blen+2;
    if (n>PATH_MAX) return NULL;
    char *s=malloc(n);
    if (s) { memcpy(s,a,alen); s[alen]='/'; memcpy(s+alen+1,b,blen+1); }
    return s;
}
static void record_free(struct eb_record *r) {
    free(r->app_id); free(r->registry_file); free(r->home); free(r->package_file); memset(r,0,sizeof(*r));
}
void eb_records_free(struct eb_records *r) {
    for (size_t n=0;n<r->count;++n) record_free(&r->items[n]);
    free(r->items); memset(r,0,sizeof(*r));
}
static int add_record(struct eb_records *out, const char *root, const char *dir,
                      const char *name, uint32_t manager) {
    struct eb_record r={0}; struct json reg={0},pkg={0}; int result=0;
    size_t n=strlen(name);
    if (n<=5 || strcmp(name+n-5,".json")) return 0;
    r.app_id=strndup(name,n-5); r.registry_file=join(dir,name);
    if (!r.app_id || !r.registry_file) { result=-1; goto done; }
    if (json_load(r.registry_file,&reg)<0) goto done;
    if (uid_value(&reg,field(&reg,0,"userId"),&r.uid)<0) goto done;
    int id=field(&reg,0,"appId");
    if (id>=0 && !equals(&reg,id,r.app_id)) goto done;
    char home[32]; snprintf(home,sizeof(home),"oap_%u",r.uid);
    r.home=join(root,home); if (!r.home) { result=-1; goto done; }
    r.package_file=join(r.home,"source/package.json");
    if (!r.package_file) { result=-1; goto done; }
    if (json_load(r.package_file,&pkg)<0) goto done;
    int deps=field(&pkg,0,"mguRequires");
    if (!equals(&pkg,field(&pkg,0,"name"),r.app_id) ||
        !equals(&pkg,field(&pkg,0,"author"),"IterioDev") ||
        !equals(&pkg,field(&pkg,0,"productName"),"Drive Recorder") ||
        field(&pkg,deps,"iteriodev-drplay")<0) goto done;
    r.storage_capable=field(&pkg,deps,"easy-bimmer-driverecorder-storage")>=0;
    r.manager_uid=manager;
    for (size_t k=0;k<out->count;++k)
        if (out->items[k].uid==r.uid && !strcmp(out->items[k].app_id,r.app_id)) goto done;
    struct eb_record *items=realloc(out->items,(out->count+1)*sizeof(*items));
    if (!items) { result=-1; goto done; }
    out->items=items; out->items[out->count++]=r; memset(&r,0,sizeof(r));
done:
    json_free(&reg); json_free(&pkg); record_free(&r); return result;
}
static int scan_config(struct eb_records *out, const char *root, const char *config) {
    struct json j={0}; uint32_t uid; int result=0;
    if (json_load(config,&j)<0) return 0;
    int arr=field(&j,0,"mainAppUids");
    if (arr<0 || j.t[arr].type!=ARRAY || j.t[arr].next==(size_t)arr+1 ||
        uid_value(&j,arr+1,&uid)<0) { json_free(&j); return 0; }
    json_free(&j);
    char suffix[64]; snprintf(suffix,sizeof(suffix),"oap_%u/data/apps",uid);
    char *path=join(root,suffix); if (!path) return -1;
    DIR *d=opendir(path); if (!d) { free(path); return 0; }
    struct dirent *entry;
    while ((entry=readdir(d))) if (add_record(out,root,path,entry->d_name,uid)<0) { result=-1; break; }
    closedir(d); free(path); return result;
}
int eb_discover(struct eb_records *out) {
    memset(out,0,sizeof(*out));
    const char *root=getenv("EB_DR_OAP_ROOT"), *configs=getenv("EB_DR_MAINAPP_CONFIGS");
    if (!root || !*root) root="/var/opt/public/oap";
    if (!configs || !*configs) configs="/usr/lib/oap-mainapp/config/base.json:/usr/lib/oap-mainapp21/config/base.json";
    char *paths=strdup(configs), *save=NULL; if (!paths) return -1;
    for (char *p=strtok_r(paths,":",&save);p;p=strtok_r(NULL,":",&save))
        if (scan_config(out,root,p)<0) { free(paths); eb_records_free(out); return -1; }
    free(paths); return 0;
}
const struct eb_record *eb_resolve(const struct eb_records *records, uint32_t uid) {
    const struct eb_record *found=NULL;
    for (size_t n=0;n<records->count;++n) if (records->items[n].uid==uid) {
        if (found) return NULL;
        found=&records->items[n];
    }
    return found;
}
static void quote(FILE *f, const char *s) {
    fputc('"',f);
    for (;*s;++s) {
        unsigned char c=(unsigned char)*s;
        if (c=='"'||c=='\\') { fputc('\\',f); fputc(c,f); }
        else if (c<32) fprintf(f,"\\u%04x",c);
        else fputc(c,f);
    }
    fputc('"',f);
}
void eb_print_records(FILE *f, const struct eb_records *r, int storage_only) {
    int first=1; fputc('[',f);
    for (size_t n=0;n<r->count;++n) {
        const struct eb_record *a=&r->items[n];
        if (storage_only && !a->storage_capable) continue;
        if (!first) fputc(',',f);
        first=0; fputs("{\"appId\":",f); quote(f,a->app_id);
        fprintf(f,",\"uid\":%u,\"managerUid\":%u,\"registryFile\":",a->uid,a->manager_uid);
        quote(f,a->registry_file); fputs(",\"home\":",f); quote(f,a->home);
        fputs(",\"packageFile\":",f); quote(f,a->package_file);
        fprintf(f,",\"storageCapable\":%s}",a->storage_capable?"true":"false");
    }
    fputs("]\n",f);
}
