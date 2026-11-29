package handlers

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"

	"travelagency/internal/clients"
	"travelagency/internal/messages"
	"travelagency/internal/services"
)

// VeilleHandler serves the Veille tab (strategic watch) and the exchange rate.
type VeilleHandler struct {
	veille *services.VeilleService
}

// Report handles GET /api/veille: the last results, read from SQLite only.
func (h *VeilleHandler) Report(c *gin.Context) {
	report, err := h.veille.Report()
	if err != nil {
		writeError(c, err, http.StatusInternalServerError)
		return
	}
	c.JSON(http.StatusOK, report)
}

// Refresh handles POST /api/veille/refresh: runs the watch now, then answers
// with the new report. A run takes about 10 to 30 seconds.
func (h *VeilleHandler) Refresh(c *gin.Context) {
	ctx, cancel := context.WithTimeout(clients.WithTrigger(c.Request.Context(), "veille_refresh"), 90*time.Second)
	defer cancel()
	if _, err := h.veille.Run(ctx); err != nil {
		if errors.Is(err, services.ErrWatchRunning) {
			respond(c, http.StatusConflict, "conflict",
				messages.New("veille.running", "A check is already running: the results will appear in a few seconds."))
			return
		}
		writeError(c, err, http.StatusInternalServerError)
		return
	}
	h.Report(c)
}

// Export handles GET /api/veille/export.csv: every observation as a CSV file.
func (h *VeilleHandler) Export(c *gin.Context) {
	c.Header("Content-Type", "text/csv; charset=utf-8")
	c.Header("Content-Disposition", `attachment; filename="veille-`+time.Now().Format("2006-01-02")+`.csv"`)
	if err := h.veille.WriteCSV(c.Writer); err != nil {
		writeError(c, err, http.StatusInternalServerError)
	}
}

// Rate handles GET /api/rates/eur-dzd: the last Bank of Algeria rate, or
// {"rate": null} when it was never read.
func (h *VeilleHandler) Rate(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{"rate": h.veille.Rate()})
}
