//go:build !unix

package store

// PrivateUmask is a no-op where there is no umask.
func PrivateUmask() {}
