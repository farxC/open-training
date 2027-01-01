//go:build unix

package store

import "syscall"

// PrivateUmask makes every file the process creates readable only by its
// owner, including SQLite's -wal and -shm files and the backups. Call it
// first thing in main.
func PrivateUmask() { syscall.Umask(0o077) }
