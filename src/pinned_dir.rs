//! Safe reads relative to a pinned directory descriptor.
//!
//! Both `/proc/<pid>` inspection (`app.rs`) and `/sys/class/hwmon/...` reads
//! (`hwmon.rs`) need the same kernel guarantee: once a directory is opened,
//! entry reads must stay inside that directory and must not follow a symlink
//! or use a replaced path.

use std::ffi::CString;
use std::fs::File;
use std::io::Read;
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd, RawFd};
use std::os::unix::ffi::OsStrExt;
use std::path::Path;

/// An opened directory whose entries can only be read through its fd.
#[derive(Debug)]
pub struct PinnedDir {
    fd: OwnedFd,
}

impl PinnedDir {
    /// Opens `path` as a directory pinned by this descriptor.
    pub fn open(path: impl AsRef<Path>) -> Option<Self> {
        let path = CString::new(path.as_ref().as_os_str().as_bytes()).ok()?;
        // SAFETY: path is a valid C string; open fails with -1 on error.
        let fd = unsafe {
            libc::open(
                path.as_ptr(),
                libc::O_RDONLY | libc::O_DIRECTORY | libc::O_CLOEXEC,
            )
        };
        if fd < 0 {
            return None;
        }
        // SAFETY: fd is a newly opened descriptor that we own.
        Some(Self {
            fd: unsafe { OwnedFd::from_raw_fd(fd) },
        })
    }

    /// Reads a regular entry by name without following symlinks.
    pub fn read(&self, name: &str) -> Option<Vec<u8>> {
        let name = CString::new(name).ok()?;
        // SAFETY: dirfd is an open directory; name is a valid C string.
        let fd = unsafe {
            libc::openat(
                self.fd.as_raw_fd(),
                name.as_ptr(),
                libc::O_RDONLY | libc::O_CLOEXEC | libc::O_NOFOLLOW,
            )
        };
        if fd < 0 {
            return None;
        }
        // SAFETY: fd is a newly opened file we own.
        let mut file = unsafe { File::from_raw_fd(fd) };
        let mut buf = Vec::new();
        file.read_to_end(&mut buf).ok()?;
        Some(buf)
    }

    /// Reads a symlink target by name relative to the pinned directory.
    pub fn readlink(&self, name: &str) -> Option<Vec<u8>> {
        let name = CString::new(name).ok()?;
        let mut buf = [0u8; 4096];
        // SAFETY: dirfd is an open directory, name is a valid C string, and
        // buf is writable for its full length.
        let n = unsafe {
            libc::readlinkat(
                self.fd.as_raw_fd(),
                name.as_ptr(),
                buf.as_mut_ptr().cast(),
                buf.len(),
            )
        };
        if n < 0 {
            return None;
        }
        let n = usize::try_from(n).ok()?;
        if n >= buf.len() {
            return None;
        }
        Some(buf[..n].to_vec())
    }

    /// Returns the owning uid of the pinned directory.
    pub fn owner_uid(&self) -> Option<u32> {
        let mut st = std::mem::MaybeUninit::<libc::stat>::uninit();
        // SAFETY: fstat writes a complete stat buffer on success.
        let rc = unsafe { libc::fstat(self.fd.as_raw_fd(), st.as_mut_ptr()) };
        if rc < 0 {
            return None;
        }
        // SAFETY: fstat initialized st.
        Some(unsafe { st.assume_init() }.st_uid)
    }
}

impl AsRawFd for PinnedDir {
    fn as_raw_fd(&self) -> RawFd {
        self.fd.as_raw_fd()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::os::unix::fs::symlink;

    #[test]
    fn read_refuses_symlink_and_readlink_returns_target() {
        let base = std::env::temp_dir().join("wv-pinned-dir-symlink");
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(&base).unwrap();
        fs::write(base.join("target"), b"data").unwrap();
        symlink("target", base.join("link")).unwrap();

        let dir = PinnedDir::open(&base).expect("open pinned dir");
        assert_eq!(dir.read("target").as_deref(), Some(&b"data"[..]));
        assert!(
            dir.read("link").is_none(),
            "O_NOFOLLOW must refuse symlinks"
        );
        assert_eq!(dir.readlink("link").as_deref(), Some(&b"target"[..]));
        let _ = fs::remove_dir_all(&base);
    }
}
