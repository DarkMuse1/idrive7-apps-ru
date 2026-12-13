typedef unsigned long pthread_t;
int pthread_create(pthread_t *t, const void *a, void *(*f)(void *), void *x) { (void)t; (void)a; (void)f; (void)x; return 0; }
int pthread_detach(pthread_t t) { (void)t; return 0; }
int pthread_once(int *o, void (*f)(void)) { (void)o; (void)f; return 0; }
int pthread_sigmask(int h, const void *s, void *o) { (void)h; (void)s; (void)o; return 0; }
int pthread_mutex_lock(void *m) { (void)m; return 0; }
int pthread_mutex_unlock(void *m) { (void)m; return 0; }
int pthread_join(pthread_t t, void **r) { (void)t; (void)r; return 0; }
int pthread_mutex_trylock(void *m) { (void)m; return 0; }
