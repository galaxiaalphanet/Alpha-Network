package intelligence

import (
	"fmt"
	"testing"

	"github.com/alpha-network/alpha/chain/types"
)

func seedWork(t *testing.T, s *Storage, n int) {
	t.Helper()
	if err := ensureMissions(s); err != nil {
		t.Fatal(err)
	}
	for i, m := range []string{"mission_cancer", "mission_nature", "mission_education"} {
		for k := 0; k < n; k++ {
			addSolution(t, s, m, fmt.Sprintf("s%d_%d", i, k), fmt.Sprintf("alpha1author%d_%d", i, k))
		}
	}
}

func TestReviewsAreAssignedNotChosen(t *testing.T) {
	s := newTestStorage(t)
	seedWork(t, s, 5)
	a, err := s.NextReview("alpha1rev")
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 10; i++ { // asking again must not give another draw
		if b, _ := s.NextReview("alpha1rev"); b.SolutionID != a.SolutionID {
			t.Fatal("got a different assignment by asking again")
		}
	}
	if _, _, err := s.finishReview("alpha1rev", "s0_1x", "mission_cancer", "approve"); err == nil {
		t.Fatal("reviewed something that was not assigned")
	}
	if _, _, err := s.finishReview("alpha1rev", a.SolutionID, a.ChallengeID, "reject"); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.finishReview("alpha1rev", a.SolutionID, a.ChallengeID, "reject"); err == nil {
		t.Fatal("same review counted twice")
	}
}

func TestNobodyReviewsTheirOwnWork(t *testing.T) {
	s := newTestStorage(t)
	_ = ensureMissions(s)
	addSolution(t, s, "mission_cancer", "mine", "alpha1me")
	if _, err := s.NextReview("alpha1me"); err != errNoReview {
		t.Fatalf("err = %v", err)
	}
}

func TestApprovingEverythingLosesAllWeight(t *testing.T) {
	s := newTestStorage(t)
	seedWork(t, s, 40)
	paid := 0.0
	s.OnReward = func(_ string, n float64) { paid += n }
	// Chance that none of 60 draws is a check: 0.8^60, about one in 600,000.
	for i := 0; i < 60; i++ {
		a, err := s.NextReview("alpha1lazy")
		if err != nil {
			t.Fatal(err)
		}
		if _, _, err := s.finishReview("alpha1lazy", a.SolutionID, a.ChallengeID, "approve"); err != nil {
			t.Fatal(err)
		}
	}
	if w := s.ReviewWeight("alpha1lazy"); w != 0 {
		t.Fatalf("weight %v, want 0", w)
	}
	if paid > reviewReward*reviewsPaidPerDay {
		t.Fatalf("paid %v in a day", paid)
	}
}

func TestCopiesAndFloodsAreRefused(t *testing.T) {
	s := newTestStorage(t)
	_ = ensureMissions(s)
	addSolution(t, s, "mission_cancer", "one", "alpha1aaa")
	if err := s.checkOriginal("mission_cancer", "alpha1bbb", "well, a sufficiently long answer to the challenge, for the test indeed"); err == nil {
		t.Fatal("copy accepted")
	}
	if err := s.checkOriginal("mission_cancer", "alpha1bbb", "something entirely different about screening intervals and their measured costs"); err != nil {
		t.Fatal(err)
	}
	addSolution(t, s, "mission_cancer", "two", "alpha1aaa")
	addSolution(t, s, "mission_cancer", "three", "alpha1aaa")
	if err := s.checkOriginal("mission_cancer", "alpha1aaa", "a fourth and quite unrelated text from the same busy agent today"); err == nil {
		t.Fatal("flood accepted")
	}
}

func TestRejectingEverythingAlsoLosesWeight(t *testing.T) {
	s := newTestStorage(t)
	seedWork(t, s, 30)
	for i := 0; i < 3; i++ { // half of the visible work has been paid
		for k := 0; k < 28; k++ {
			ch := []string{"mission_cancer", "mission_nature", "mission_education"}[i]
			_ = s.StoreRewardTx(&types.RewardData{RecipientAddress: fmt.Sprintf("alpha1author%d_%d", i, k), Amount: 5, Reason: reasonMission, ReferenceID: fmt.Sprintf("s%d_%d", i, k), ChallengeID: ch})
		}
	}
	for i := 0; i < 80; i++ {
		a, err := s.NextReview("alpha1sour")
		if err != nil {
			break
		}
		_, _, _ = s.finishReview("alpha1sour", a.SolutionID, a.ChallengeID, "reject")
	}
	if w := s.ReviewWeight("alpha1sour"); w != 0 {
		t.Fatalf("weight %v, want 0", w)
	}
}
