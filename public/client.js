"use strict";

function updateClock() {
    const now = new Date();
    const clock = document.getElementById("clock");
    const date = document.getElementById("date");

    if (clock) {
        clock.textContent = now.toLocaleTimeString("de-AT", {
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit"
        });
    }
    if (date) {
        date.textContent = now.toLocaleDateString("de-AT", {
            weekday: "long",
            day: "2-digit",
            month: "long",
            year: "numeric"
        });
    }
}

function bindIconInputs() {
    document.querySelectorAll("[data-icon-input]").forEach((input) => {
        input.addEventListener("change", () => {
            const file = input.files && input.files[0];
            const form = input.closest("[data-icon-form]");
            const hidden = form.querySelector('input[name="iconData"]');
            const preview = form.querySelector("[data-icon-preview]");
            const submit = form.querySelector('button[type="submit"]');

            if (!file) {
                hidden.value = "";
                return;
            }
            if (file.size > 5 * 1024 * 1024) {
                input.value = "";
                hidden.value = "";
                window.alert("Icons duerfen maximal 5 MB gross sein.");
                return;
            }

            submit.disabled = true;
            const reader = new FileReader();
            reader.addEventListener("load", () => {
                hidden.value = reader.result;
                preview.innerHTML = "";
                const image = document.createElement("img");
                image.src = reader.result;
                image.alt = "Vorschau";
                preview.append(image);
                submit.disabled = false;
            });
            reader.addEventListener("error", () => {
                hidden.value = "";
                submit.disabled = false;
                window.alert("Das Icon konnte nicht gelesen werden.");
            });
            reader.readAsDataURL(file);
        });
    });
}

function bindConfirmations() {
    document.querySelectorAll("form[data-confirm]").forEach((form) => {
        form.addEventListener("submit", (event) => {
            if (!window.confirm(form.dataset.confirm)) {
                event.preventDefault();
            }
        });
    });
}

updateClock();
window.setInterval(updateClock, 1000);
bindIconInputs();
bindConfirmations();
