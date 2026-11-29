package clients

// Bank of Algeria client: reads the official daily exchange-rate table
// (https://www.bank-of-algeria.dz/taux-de-change-journalier/). No key.
//
//	EURRate  -> 1 EUR in DZD, and the date of the quotation
//
// The page is HTML, so it is read with goquery: the table holds a date row,
// then rows of "currency, rate" pairs (USD 137.0489 EUR 150.3564 ...).
// Agency prices stay in euros; the rate only adds an estimate in dinars.

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/PuerkitoBio/goquery"
)

const (
	exchangeAPIName = "Bank of Algeria"
	exchangeFile    = "exchange_client.go"
	// ExchangeSource is the page the rate is read from (also shown to users).
	ExchangeSource = "https://www.bank-of-algeria.dz/taux-de-change-journalier/"
)

// ExchangeRate is one quotation.
type ExchangeRate struct {
	Rate float64 `json:"rate"`
	Date string  `json:"date"` // YYYY-MM-DD
}

// ExchangeClient reads the Bank of Algeria site.
type ExchangeClient struct {
	http *http.Client
	rec  Recorder
}

// NewExchangeClient builds the client.
func NewExchangeClient(rec Recorder) *ExchangeClient {
	return &ExchangeClient{http: &http.Client{Timeout: 20 * time.Second}, rec: rec}
}

// EURRate fetches the page and returns the latest EUR quotation.
func (c *ExchangeClient) EURRate(ctx context.Context) (ExchangeRate, error) {
	req, err := http.NewRequest(http.MethodGet, ExchangeSource, nil)
	if err != nil {
		return ExchangeRate{}, fmt.Errorf("Bank of Algeria: build request: %w", err)
	}
	req.Header.Set("Accept", "text/html")
	body, _, err := doRequest(ctx, c.http, req, c.rec, callSpec{
		api:      exchangeAPIName,
		file:     exchangeFile,
		endpoint: ExchangeSource,
		params:   "currency=EUR",
	})
	if err != nil {
		return ExchangeRate{}, err
	}
	return ParseEURRate(body, time.Now())
}

var (
	quotationDate = regexp.MustCompile(`^(\d{2})[-/](\d{2})[-/](\d{4})$`)
	rateValue     = regexp.MustCompile(`^\d{2,3}(?:[.,]\d{1,6})?$`)
)

// ParseEURRate finds, in every table of the page, the cell that follows
// "EUR" and the date of that table. The most recent quotation wins. A future
// date or a rate outside 50-500 DZD is refused as a misreading.
func ParseEURRate(page []byte, now time.Time) (ExchangeRate, error) {
	doc, err := goquery.NewDocumentFromReader(bytes.NewReader(page))
	if err != nil {
		return ExchangeRate{}, fmt.Errorf("Bank of Algeria: read page: %w", err)
	}

	var found []ExchangeRate
	var problem error
	doc.Find("table").Each(func(_ int, table *goquery.Selection) {
		date := ""
		var rates []float64
		table.Find("tr").Each(func(_ int, row *goquery.Selection) {
			cells := row.Find("th, td").Map(func(_ int, cell *goquery.Selection) string {
				return strings.Join(strings.Fields(cell.Text()), "")
			})
			for i, cell := range cells {
				if m := quotationDate.FindStringSubmatch(cell); m != nil && date == "" {
					iso := m[3] + "-" + m[2] + "-" + m[1]
					parsed, err := time.Parse("2006-01-02", iso)
					switch {
					case err != nil:
						problem = errors.New("Bank of Algeria: invalid date " + cell)
					case parsed.After(now):
						problem = errors.New("Bank of Algeria: quotation dated in the future")
					default:
						date = iso
					}
				}
				if cell == "EUR" && i+1 < len(cells) && rateValue.MatchString(cells[i+1]) {
					value, _ := strconv.ParseFloat(strings.Replace(cells[i+1], ",", ".", 1), 64)
					rates = append(rates, value)
				}
			}
		})
		if date == "" {
			return
		}
		for _, rate := range rates {
			if rate < 50 || rate > 500 {
				problem = fmt.Errorf("Bank of Algeria: EUR rate %.4f is out of range", rate)
				continue
			}
			found = append(found, ExchangeRate{Rate: rate, Date: date})
		}
	})

	if len(found) == 0 {
		if problem != nil {
			return ExchangeRate{}, problem
		}
		return ExchangeRate{}, errors.New("Bank of Algeria: no dated EUR rate in the page")
	}
	best := found[0]
	for _, f := range found[1:] {
		if f.Date > best.Date {
			best = f
		}
	}
	return best, nil
}
