package model

type FinishCleanup struct {
	Action       string
	TargetBranch string
	TargetHead   string
	ExpectedHead string
	LossToken    string
}
