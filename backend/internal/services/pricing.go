package services

import "math"

// OpenStreetMap, Geoapify and hotel websites do not publish room prices, and
// this project does not invent data. A price is therefore an agency decision:
// when a hotel is first referenced it receives the agency's base rate for its
// star category (the grid below), and the agency can change it at any time in
// the Hotels Database Manager. The UI labels it "agency rate".
var agencyBaseRates = map[int]float64{
	0: 80, // star rating unknown
	1: 45,
	2: 65,
	3: 95,
	4: 150,
	5: 280,
}

// AgencyRateForStars returns the agency's base nightly rate (EUR) for a
// star category.
func AgencyRateForStars(stars int) float64 {
	if rate, ok := agencyBaseRates[stars]; ok {
		return rate
	}
	return agencyBaseRates[0]
}

// RoomsForGuests returns how many double rooms a party needs.
func RoomsForGuests(guests int) int {
	if guests < 1 {
		return 1
	}
	return (guests + 1) / 2
}

// BookingTotal computes nights x rooms x nightly rate, rounded to cents.
func BookingTotal(pricePerNight float64, nights, guests int) float64 {
	total := pricePerNight * float64(nights) * float64(RoomsForGuests(guests))
	return math.Round(total*100) / 100
}
