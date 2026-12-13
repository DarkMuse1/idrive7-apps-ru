# MGU glibc 2.27 link stubs

The MGU runs glibc 2.27, where `dlsym` lives in `libdl.so.2` and the pthread
functions in `libpthread.so.0`. A library linked on a current glibc (2.34+)
records those symbols as `libc.so.6` references, and glibc 2.27 then refuses
to load it (`symbol dlsym version GLIBC_2.2.5 not defined in file libc.so.6`).
This happened in the car on 2026-12-01 and took CarPlay down.

These stubs only exist at link time: they give the linker `libdl.so.2` and
`libpthread.so.0` with the `GLIBC_2.2.5` versions (and `pow@GLIBC_2.2.5` in
`libm.so.6`, which current glibc versions as 2.29), so the resulting `NEEDED`
and version-needed entries match the MGU. They are never shipped or loaded.
`check_mgu_abi.py` verifies the result.
