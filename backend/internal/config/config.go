// Package config loads runtime settings from environment variables (and from
// a local .env file when one exists).
package config

import (
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/joho/godotenv"
)

// Config holds every setting the server needs. API keys are optional: an empty
// key disables only the feature that depends on it.
type Config struct {
	Port             string
	DBPath           string
	FrontendOrigin   string
	CacheTTL         time.Duration
	GeoapifyKey      string
	TavilyKey        string
	AviationStackKey string
	AviationStackURL string
	OverpassURLs     []string
}

var defaultOverpassURLs = []string{
	"https://overpass-api.de/api/interpreter",
	"https://maps.mail.ru/osm/tools/overpass/api/interpreter",
	"https://overpass.private.coffee/api/interpreter",
}

// Load reads the configuration. A missing .env file is not an error.
func Load() Config {
	_ = godotenv.Load()

	ttlHours, err := strconv.Atoi(getenv("CACHE_TTL_HOURS", "24"))
	if err != nil || ttlHours <= 0 {
		ttlHours = 24
	}

	overpass := splitList(os.Getenv("OVERPASS_URLS"))
	if len(overpass) == 0 {
		overpass = defaultOverpassURLs
	}

	return Config{
		Port:             getenv("PORT", "8080"),
		DBPath:           getenv("DB_PATH", "data/travel.db"),
		FrontendOrigin:   getenv("FRONTEND_ORIGIN", "http://localhost:5173"),
		CacheTTL:         time.Duration(ttlHours) * time.Hour,
		GeoapifyKey:      strings.TrimSpace(os.Getenv("GEOAPIFY_API_KEY")),
		TavilyKey:        strings.TrimSpace(os.Getenv("TAVILY_API_KEY")),
		AviationStackKey: strings.TrimSpace(os.Getenv("AVIATIONSTACK_API_KEY")),
		AviationStackURL: getenv("AVIATIONSTACK_BASE_URL", "https://api.aviationstack.com/v1"),
		OverpassURLs:     overpass,
	}
}

func getenv(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func splitList(raw string) []string {
	var out []string
	for _, part := range strings.Split(raw, ",") {
		if p := strings.TrimSpace(part); p != "" {
			out = append(out, p)
		}
	}
	return out
}
