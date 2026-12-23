const language = typeof navigator === "undefined" ? "en" : navigator.language.split("-")[0];
export const groupText =
  language === "sv"
    ? {
        progress: (n: number, size: number) => `Fråga ${n} av ${size} i gruppen`,
        locks: "Om du fortsätter låses svaret.",
        confirm: "Skicka svaret och visa nästa fråga? Du kan inte ändra svaret efteråt.",
        next: "Skicka svar och fortsätt",
        locked: "Frågan är låst",
        required: "Besvara frågan innan du fortsätter.",
        finish: "Slutför frågorna i gruppen innan du lämnar in.",
        order: "Följ frågorna i ordning. Inskickade svar kan inte ändras.",
        zoom: "Förstora",
        close: "Stäng bild",
        more: "Zooma in",
        less: "Zooma ut",
      }
    : language === "es"
      ? {
          progress: (n: number, size: number) => `Pregunta ${n} de ${size} del grupo`,
          locks: "Al continuar se bloquea esta respuesta.",
          confirm:
            "¿Enviar la respuesta y mostrar la siguiente pregunta? No podrás cambiar esta respuesta.",
          next: "Enviar respuesta y continuar",
          locked: "Pregunta bloqueada",
          required: "Responde a esta pregunta antes de continuar.",
          finish: "Completa las preguntas del grupo antes de entregar.",
          order: "Sigue el orden del grupo. Las respuestas enviadas no se pueden cambiar.",
          zoom: "Ampliar",
          close: "Cerrar imagen",
          more: "Acercar",
          less: "Alejar",
        }
      : {
          progress: (n: number, size: number) => `Question ${n} of ${size} in this group`,
          locks: "Continuing locks this answer.",
          confirm:
            "Submit this answer and reveal the next question? You cannot change this answer afterwards.",
          next: "Submit answer and continue",
          locked: "Question locked",
          required: "Answer this question before continuing.",
          finish: "Complete the staged questions before submitting.",
          order: "Follow the question group in order. Submitted stages cannot be changed.",
          zoom: "Enlarge",
          close: "Close image",
          more: "Zoom in",
          less: "Zoom out",
        };
