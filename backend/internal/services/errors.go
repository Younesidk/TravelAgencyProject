package services

import (
	"errors"

	"travelagency/internal/messages"
)

// ErrNotFound is returned when a requested row does not exist.
var ErrNotFound = errors.New("record not found")

// ConflictError is returned when an operation is valid in itself but clashes
// with the current state of the database (HTTP 409).
type ConflictError struct {
	Msg messages.Message
}

func (e *ConflictError) Error() string { return e.Msg.Text }

func conflict(code, text string, kv ...string) *ConflictError {
	return &ConflictError{Msg: messages.New(code, text, kv...)}
}
