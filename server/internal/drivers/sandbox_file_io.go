package drivers

import (
	"context"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"github.com/google/uuid"
)

func openSandboxDirectory(root *os.Root, name string) (*os.Root, error) {
	info, err := root.Lstat(name)
	if err != nil {
		return nil, err
	}
	if !info.IsDir() {
		return nil, fmt.Errorf("not a sandbox directory: %s", name)
	}
	return root.OpenRoot(name)
}

func makeSandboxDirectory(root *os.Root, name string) (*os.Root, error) {
	if err := root.MkdirAll(name, 0o777); err != nil {
		return nil, err
	}
	dir, err := openSandboxDirectory(root, name)
	if err != nil {
		return nil, err
	}
	// Set mode on the opened directory, so a subsequent rename or symlink
	// replacement cannot change the mode of another filesystem object.
	f, err := dir.Open(".")
	if err == nil {
		err = f.Chmod(0o777)
		f.Close()
	}
	if err != nil {
		dir.Close()
		return nil, err
	}
	return dir, nil
}

func (d *DockerSandbox) openWorkspaceRoot(sessionID string, create bool) (*os.Root, error) {
	parent, err := os.OpenRoot(d.workspaceRoot)
	if err != nil {
		return nil, err
	}
	defer parent.Close()
	key := sandboxSessionKey(sessionID)
	if !create {
		return openSandboxDirectory(parent, key)
	}
	root, err := makeSandboxDirectory(parent, key)
	if err != nil {
		return nil, err
	}
	for _, name := range []string{"uploads", "outputs", "knowledge"} {
		dir, err := makeSandboxDirectory(root, name)
		if err != nil {
			root.Close()
			return nil, err
		}
		dir.Close()
	}
	return root, nil
}

func sandboxRelativePath(workspace, remotePath string) (string, error) {
	target, err := safeJoinNoSymlink(workspace, remotePath)
	if err != nil {
		return "", err
	}
	return filepath.Rel(workspace, target)
}

func writeSandboxFile(ctx context.Context, root *os.Root, rel string, content io.Reader) error {
	parent, name := filepath.Dir(rel), filepath.Base(rel)
	if err := root.MkdirAll(parent, 0o777); err != nil {
		return err
	}
	dir, err := root.OpenRoot(parent)
	if err != nil {
		return err
	}
	defer dir.Close()

	mode := os.FileMode(0o666)
	info, err := dir.Lstat(name)
	if err == nil {
		if !info.Mode().IsRegular() {
			return fmt.Errorf("refusing to overwrite non-regular sandbox file %s", rel)
		}
		mode = info.Mode().Perm()
	} else if !os.IsNotExist(err) {
		return err
	}

	temp := ".corpdock-upload-" + uuid.NewString()
	f, err := dir.OpenFile(temp, os.O_WRONLY|os.O_CREATE|os.O_EXCL, mode)
	if err != nil {
		return err
	}
	defer dir.Remove(temp)
	n, err := io.Copy(f, io.LimitReader(content, maxSandboxUploadBytes+1))
	if err == nil && info != nil {
		err = f.Chmod(mode)
	}
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	if n > maxSandboxUploadBytes {
		return fmt.Errorf("sandbox upload exceeds %d MiB limit", maxSandboxUploadBytes>>20)
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	return dir.Rename(temp, name)
}

func readSandboxFile(root *os.Root, rel string) (*os.File, error) {
	info, err := root.Lstat(rel)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, fmt.Errorf("not a regular sandbox file: %s", rel)
	}
	f, err := root.OpenFile(rel, sandboxReadFlags, 0)
	if err != nil {
		return nil, err
	}
	info, err = f.Stat()
	if err != nil || !info.Mode().IsRegular() {
		f.Close()
		if err != nil {
			return nil, err
		}
		return nil, fmt.Errorf("not a regular sandbox file: %s", rel)
	}
	return f, nil
}

func sandboxOutputNames(root *os.Root) ([]string, error) {
	dir, err := openSandboxDirectory(root, "outputs")
	if err != nil {
		return nil, err
	}
	defer dir.Close()
	entries, err := fs.ReadDir(dir.FS(), ".")
	if err != nil {
		return nil, err
	}
	var names []string
	for _, entry := range entries {
		if entry.Type().IsRegular() && !strings.HasPrefix(entry.Name(), ".") {
			names = append(names, entry.Name())
		}
	}
	return names, nil
}

// cleanSandboxDirectory keeps the root and the standard workspace
// subdirectories mounted and usable while clearing their contents.
func cleanSandboxDirectory(ctx context.Context, root *os.Root, keepStandardDirs bool) error {
	entries, err := fs.ReadDir(root.FS(), ".")
	if err != nil {
		return err
	}
	for _, entry := range entries {
		if err := ctx.Err(); err != nil {
			return err
		}
		name := entry.Name()
		if keepStandardDirs && entry.IsDir() && (name == "uploads" || name == "outputs" || name == "knowledge") {
			dir, err := openSandboxDirectory(root, name)
			if err != nil {
				return err
			}
			err = cleanSandboxDirectory(ctx, dir, false)
			dir.Close()
			if err != nil {
				return err
			}
			continue
		}
		if err := root.RemoveAll(name); err != nil {
			return err
		}
	}
	return nil
}
