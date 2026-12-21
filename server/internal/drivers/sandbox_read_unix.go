//go:build unix

package drivers

import (
	"os"

	"golang.org/x/sys/unix"
)

// O_NONBLOCK prevents a substituted FIFO from blocking the host. O_NOFOLLOW
// prevents the final path element from being replaced with a symbolic link.
const sandboxReadFlags = os.O_RDONLY | unix.O_NONBLOCK | unix.O_NOFOLLOW
