// Package handlers exposes the REST API consumed by the React frontend.
// Handlers only parse the request, call a service, and shape the answer.
package handlers

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"

	"travelagency/internal/clients"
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
func writeError(c *gin.Context, err error, fallbackStatus int) {
	var (
		fieldErrs validators.FieldErrors
		conflict  *services.ConflictError
	)
	switch {
	case errors.As(err, &fieldErrs):
		c.JSON(http.StatusBadRequest, gin.H{
			"error":   "validation_failed",
			"message": "Some fields are invalid.",
			"fields":  fieldErrs,
		})
	case errors.Is(err, services.ErrNotFound):
		c.JSON(http.StatusNotFound, gin.H{"error": "not_found", "message": "The requested record does not exist."})
	case errors.Is(err, clients.ErrNoMatch):
		c.JSON(http.StatusNotFound, gin.H{"error": "not_found", "message": err.Error()})
	case errors.As(err, &conflict):
		c.JSON(http.StatusConflict, gin.H{"error": "conflict", "message": conflict.Message})
	case clients.IsMissingKey(err):
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "missing_api_key", "message": err.Error()})
	default:
		code := "upstream_error"
		if fallbackStatus == http.StatusInternalServerError {
			code = "internal_error"
		}
		c.JSON(fallbackStatus, gin.H{"error": code, "message": err.Error()})
	}
}

// badRequest answers 400 with a single field error.
func badRequest(c *gin.Context, field, message string) {
	writeError(c, validators.FieldErrors{field: message}, http.StatusBadRequest)
}

// bindJSON decodes the request body, answering 400 itself when it is not JSON.
func bindJSON(c *gin.Context, out any) bool {
	if err := c.ShouldBindJSON(out); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"error":   "invalid_json",
			"message": "The request body is not valid JSON for this endpoint: " + err.Error(),
		})
		return false
	}
	return true
}

// pathID reads a positive integer path parameter, answering 400 itself when
// it is malformed.
func pathID(c *gin.Context, name string) (uint, bool) {
	id, err := strconv.ParseUint(c.Param(name), 10, 32)
	if err != nil || id == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid_id", "message": name + " must be a positive integer"})
		return 0, false
	}
	return uint(id), true
}
