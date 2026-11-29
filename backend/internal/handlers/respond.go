// Package handlers exposes the REST API consumed by the React frontend.
// Handlers only parse the request, call a service, and shape the answer.
package handlers

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"

	"travelagency/internal/clients"
	"travelagency/internal/messages"
	"travelagency/internal/services"
	"travelagency/internal/validators"
)

// writeError maps an error to an HTTP status and a JSON body:
//
//	validators.FieldErrors   -> 400, with one message per field
//	not found / no match     -> 404
//	services.ConflictError   -> 409
//	clients.MissingKeyError  -> 503, the message names the missing variable
//	anything else            -> fallbackStatus (502 for API failures, 500 otherwise)
//
// Every body has "error" (a machine code), "message" (English) and "detail"
// (a translatable message with a code and its parameters). Validation errors
// also have "fields" (English text by field) and "codes" (translatable
// message by field); the frontend shows them in the user's language.
func writeError(c *gin.Context, err error, fallbackStatus int) {
	var (
		fieldErrs  validators.FieldErrors
		conflict   *services.ConflictError
		missingKey *clients.MissingKeyError
	)
	switch {
	case errors.As(err, &fieldErrs):
		c.JSON(http.StatusBadRequest, gin.H{
			"error":   "validation_failed",
			"message": "Some fields are invalid.",
			"detail":  messages.New("validation.failed", "Some fields are invalid."),
			"fields":  fieldErrs.Texts(),
			"codes":   fieldErrs,
		})
	case errors.Is(err, services.ErrNotFound):
		respond(c, http.StatusNotFound, "not_found", messages.New("record.not_found", "The requested record does not exist."))
	case errors.Is(err, clients.ErrNoMatch):
		respond(c, http.StatusNotFound, "not_found", messages.New("city.not_found", err.Error()))
	case errors.As(err, &conflict):
		respond(c, http.StatusConflict, "conflict", conflict.Msg)
	case errors.As(err, &missingKey):
		respond(c, http.StatusServiceUnavailable, "missing_api_key",
			messages.New("api_key.missing", err.Error(), "api", missingKey.API, "env", missingKey.EnvVar))
	default:
		code := "upstream_error"
		detail := messages.From(err)
		if detail.Code == "error" {
			detail = messages.New("upstream.failed", err.Error(), "error", err.Error())
		}
		if fallbackStatus == http.StatusInternalServerError {
			code = "internal_error"
			detail = messages.New("internal.error", err.Error(), "error", err.Error())
		}
		respond(c, fallbackStatus, code, detail)
	}
}

func respond(c *gin.Context, status int, code string, detail messages.Message) {
	c.JSON(status, gin.H{"error": code, "message": detail.Text, "detail": detail})
}

// badRequest answers 400 with a single field error.
func badRequest(c *gin.Context, field string, msg messages.Message) {
	writeError(c, validators.FieldErrors{field: msg}, http.StatusBadRequest)
}

// bindJSON decodes the request body, answering 400 itself when it is not JSON.
func bindJSON(c *gin.Context, out any) bool {
	if err := c.ShouldBindJSON(out); err != nil {
		respond(c, http.StatusBadRequest, "invalid_json", messages.New("request.invalid_json",
			"The request body is not valid JSON for this endpoint: "+err.Error(), "error", err.Error()))
		return false
	}
	return true
}

// pathID reads a positive integer path parameter, answering 400 itself when
// it is malformed.
func pathID(c *gin.Context, name string) (uint, bool) {
	id, err := strconv.ParseUint(c.Param(name), 10, 32)
	if err != nil || id == 0 {
		respond(c, http.StatusBadRequest, "invalid_id", messages.New("request.invalid_id",
			name+" must be a positive integer", "name", name))
		return 0, false
	}
	return uint(id), true
}
