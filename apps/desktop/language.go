package main

import (
	"sync/atomic"

	"github.com/wailsapp/wails/v3/pkg/application"
)

var nativeRussian atomic.Bool

var russianLabels = map[string]string{
	"Edit":                  "Правка",
	"Undo":                  "Отменить",
	"Redo":                  "Повторить",
	"Cut":                   "Вырезать",
	"Copy":                  "Скопировать",
	"Paste":                 "Вставить",
	"Paste and Match Style": "Вставить с учётом стиля",
	"Delete":                "Удалить",
	"Select All":            "Выбрать всё",
	"About Soviff":          "О программе Soviff",
	"Hide Soviff":           "Скрыть Soviff",
	"Hide Others":           "Скрыть остальные",
	"Show All":              "Показать все",
	"Quit Soviff":           "Выйти из Soviff",
	"Services":              "Службы",
	"Speech":                "Речь",
	"Start Speaking":        "Начать чтение",
	"Stop Speaking":         "Остановить чтение",
	"Terminal bell":         "Сигнал терминала",
	"Agent finished a turn": "Агент завершил ответ",
	"Agent turn failed":     "Агент завершил работу с ошибкой",

	"File":                           "Файл",
	"View":                           "Вид",
	"Open Soviff":                    "Открыть Soviff",
	"Agent dashboard":                "Панель агентов",
	"Settings":                       "Настройки",
	"Check for Updates…":             "Проверить обновления…",
	"Quit Completely…":               "Завершить полностью…",
	"Quit Completely":                "Завершить полностью",
	"Quit":                           "Выйти",
	"Could not open Soviff releases": "Не удалось открыть выпуски Soviff",
	"Choose a project folder":        "Выберите папку проекта",
	"Quit completely?":               "Завершить работу полностью?",
	"Close all terminal sessions and quit Soviff?": "Закрыть все сеансы терминала и выйти из Soviff?",
	"Cancel": "Отмена",
}

func nativeText(source string) string {
	if nativeRussian.Load() {
		if translated, ok := russianLabels[source]; ok {
			return translated
		}
	}
	return source
}

func translateMenu(menu *application.Menu) {
	for i := 0; menu != nil; i++ {
		item := menu.ItemAt(i)
		if item == nil {
			return
		}
		label := item.Label()
		if translated := nativeText(label); translated != label {
			item.SetLabel(translated)
		}
		translateMenu(item.GetSubmenu())
	}
}
