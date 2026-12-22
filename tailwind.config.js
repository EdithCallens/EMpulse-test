/** Tailwind-configuratie voor EMpulse.
 * Tailwind zoekt in deze bestanden welke klassen gebruikt worden
 * en zet alleen die in css/tailwind.css.
 * Opnieuw bouwen na wijzigingen: npm install && npm run build:css
 */
module.exports = {
  content: [
    "./index.html",
    "./help.html",
    "./js/**/*.js"
  ],
  theme: {
    extend: {}
  },
  plugins: []
};
