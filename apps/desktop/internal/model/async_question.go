package model

const AsyncQuestionTool = "requestUserInputAsync"

func (a Approval) IsAsyncQuestion() bool {
	return a.Kind == "question" && a.Tool == AsyncQuestionTool
}
