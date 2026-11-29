package services

import "travelagency/internal/models"

// WatchSource is one public page followed by the strategic watch.
type WatchSource struct {
	Name  string
	URL   string
	Kind  string
	Group string
}

// WatchSources lists the pages whose changes are detected. Agencies feed the
// commercial watch, competitors the competitive watch, the APS article the
// technology watch and the French travel advice the societal watch.
var WatchSources = []WatchSource{
	{"Ziguade Travel", "https://ziguadetravel.com/", "Circuits", models.WatchCommercial},
	{"Algérie Tours", "https://www.algerie-tours.com/nos-circuits/", "Circuits", models.WatchCommercial},
	{"Algérie Tours · Oran et Alger", "https://www.algerie-tours.com/circuit-culturel-oran-et-alger/", "Circuit", models.WatchCommercial},
	{"Algérie Tours · Aurès et oasis", "https://www.algerie-tours.com/circuit-aures-et-oasis-dalgerie/", "Circuit", models.WatchCommercial},
	{"Essendilène Voyages", "https://essendilene-voyages.com/Essendilene/accueilfr.html", "Agence", models.WatchCommercial},
	{"Fellaoucen Tour", "https://fellaoucentour.dz/", "Agence", models.WatchCommercial},
	{"Kabylie Voyage", "https://kabylie-voyage.com/contact/", "Agence", models.WatchCommercial},
	{"M’Zab Tours", "https://mzabtours.net/", "Agence", models.WatchCommercial},
	{"TourRadar · Algérie", "https://www.tourradar.com/d/algeria", "Plateforme concurrente", models.WatchCompetition},
	{"Nomade Aventure · Algérie", "https://www.nomade-aventure.com/voyage-algerie", "Agence concurrente", models.WatchCompetition},
	{"Terres d’Aventure · Algérie", "https://www.terdav.com/ps-algerie/tp-circuit-accompagne", "Agence concurrente", models.WatchCompetition},
	{"APS · Innovation touristique", "https://www.aps.dz/fr/algerie/education-et-technologie/mvawk748-concours-national-de-la-meilleure-innovation-touristique-intelligente-11-projets-primes", "Innovation", models.WatchTechnology},
	{"France Diplomatie · Entrée en Algérie", "https://www.diplomatie.gouv.fr/fr/information-par-pays/algerie/conseils-aux-voyageurs-entree-sejour", "Formalités", models.WatchSocietal},
	{"France Diplomatie · Sécurité", "https://www.diplomatie.gouv.fr/fr/information-par-pays/algerie/conseils-aux-voyageurs-securite", "Sécurité", models.WatchSocietal},
}

// Feeds collected by the strategic watch.
const (
	FeedMedia  = "media"  // general tourism news about Algeria
	FeedSocial = "social" // public Mastodon posts
)

// newsQueries are the Google News searches: one general feed, and one per
// watch topic (the competitive watch relies on the watched pages only).
var newsQueries = map[string]string{
	FeedMedia:              "tourisme Algérie",
	models.WatchTechnology: "Algérie tourisme numérique paiement réservation innovation when:1y",
	models.WatchCommercial: "Algérie voyage vol hôtel tarif promotion when:1y",
	models.WatchSocietal:   "Algérie visa formalités sécurité voyage when:1y",
}

// socialTags are the Mastodon hashtags read for the social feed.
var socialTags = []string{"Algerie", "Algeria", "Djanet", "Sahara", "Timimoun"}
