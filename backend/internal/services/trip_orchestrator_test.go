package services

import (
	"context"
	"errors"
	"testing"
	"time"

	"travelagency/internal/clients"
	"travelagency/internal/models"
)

// A provider that fails is only mentioned when the other one did not answer.
func TestProviderNoticesAreSilentWhenTheOtherProviderAnswered(t *testing.T) {
	failed := errors.New("timed out")
	tests := []struct {
		name                      string
		errOverpass, errNominatim error
		want                      int
	}{
		{"both answered", nil, nil, 0},
		{"overpass failed, nominatim answered", failed, nil, 0},
		{"nominatim failed, overpass answered", nil, failed, 0},
		{"both failed", failed, failed, 1},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := providerNotices("hotels", "", tc.errOverpass, tc.errNominatim)
			if len(got) != tc.want {
				t.Fatalf("got %d notices, want %d", len(got), tc.want)
			}
			if tc.want == 1 && got[0].Code != "places.overpass_failed" {
				t.Fatalf("got code %q", got[0].Code)
			}
		})
	}
}

// One Overpass lookup has a deadline, and ends with the search that started it.
func TestOverpassContextHasADeadline(t *testing.T) {
	o := &TripOrchestrator{}
	ctx, cancel := o.overpassContext(context.Background())
	defer cancel()
	deadline, ok := ctx.Deadline()
	if !ok {
		t.Fatal("the Overpass context has no deadline")
	}
	if remaining := time.Until(deadline); remaining > overpassBudget || remaining < overpassBudget-time.Second {
		t.Fatalf("deadline in %v, want about %v", remaining, overpassBudget)
	}

	parent, stop := context.WithCancel(context.Background())
	child, cancelChild := o.overpassContext(parent)
	defer cancelChild()
	stop()
	select {
	case <-child.Done():
	case <-time.After(time.Second):
		t.Fatal("the Overpass context outlived its parent")
	}
}

// The travel estimate grows with the distance and depends on the mode.
func TestEstimateTravel(t *testing.T) {
	walkD, walkT := clients.EstimateTravel(36.75, 3.05, 36.76, 3.06, "walk")
	driveD, driveT := clients.EstimateTravel(36.75, 3.05, 36.76, 3.06, "drive")
	if walkD != driveD || walkD < 1000 || walkD > 2500 {
		t.Fatalf("distance %v m", walkD)
	}
	if !(driveT < walkT) || walkT < 600 {
		t.Fatalf("walk %v s, drive %v s", walkT, driveT)
	}
}

// The same hotel stored once per provider is shown once, as its more complete row.
func TestUniqueHotelsKeepsTheMoreCompleteRow(t *testing.T) {
	rows := []models.Hotel{
		{ID: 1, SourceAPI: "overpass", Name: "Hotel AZ", Lat: 36.7300, Lon: 3.0900},
		{ID: 2, SourceAPI: "geoapify", Name: "hotel  az", Lat: 36.7301, Lon: 3.0901, Address: "Avenue Rabia Mohamed"},
		{ID: 3, SourceAPI: "overpass", Name: "Hotel AZ", Lat: 36.7700, Lon: 3.0500}, // same name, another part of town
		{ID: 4, SourceAPI: "manual", Name: "Agency House"},                          // no coordinates
		{ID: 5, SourceAPI: "manual", Name: "Agency House"},                          // no coordinates: never merged
		{ID: 6, SourceAPI: "geoapify", Name: "Hôtel Oasis", Lat: 36.7400, Lon: 3.0800, Stars: 5},
	}

	got := map[uint]bool{}
	for _, hotel := range uniqueHotels(rows) {
		got[hotel.ID] = true
	}

	want := []uint{2, 3, 4, 5, 6}
	if len(got) != len(want) {
		t.Fatalf("kept hotels %v, want %v", got, want)
	}
	for _, id := range want {
		if !got[id] {
			t.Fatalf("hotel %d was dropped; kept %v, want %v", id, got, want)
		}
	}
}

func TestUniqueActivitiesKeepsTheMoreCompleteRow(t *testing.T) {
	rows := []models.Activity{
		{ID: 1, Name: "Jardin d'Essai", Lat: 36.7480, Lon: 3.0760},
		{ID: 2, Name: "Jardin d'Essai", Lat: 36.7481, Lon: 3.0761, OpeningHours: "Mo-Su 09:00-18:00"},
		{ID: 3, Name: "Bassin Anglais", Lat: 36.7482, Lon: 3.0762},
	}

	kept := uniqueActivities(rows)
	if len(kept) != 2 {
		t.Fatalf("kept %d activities, want 2", len(kept))
	}
	for _, activity := range kept {
		if activity.ID == 1 {
			t.Fatal("the row without opening hours was kept instead of the complete one")
		}
	}
}
