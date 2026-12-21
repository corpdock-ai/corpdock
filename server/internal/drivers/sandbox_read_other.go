//go:build !unix

package drivers

import "os"

const sandboxReadFlags = os.O_RDONLY
