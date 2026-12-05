// Classic script so it runs even if ES modules fail when opened via file://.
(function () {
  var main = document.getElementById("village-main");
  var note = document.getElementById("boot-note");
  if (!main || !note) return;
  main.addEventListener("error", function () {
    note.textContent =
      "The village script did not load. Open this page over http (the UltronView server, or a web server for an exported showcase), not from a file address.";
    note.hidden = false;
    var conn = document.getElementById("conn");
    if (conn) {
      conn.textContent = "No data";
      conn.setAttribute("data-mode", "unavailable");
    }
  });
})();
