from persephone import userdata


def test_add_list_update_delete_quotes(client, add_book):
    book = add_book("The Odyssey")
    url = f"/api/books/{book['id']}/quotes"
    assert client.get(url).json() == []

    response = client.post(url, json={"text": "  Sing to me of the man, Muse  ", "page": 3})
    assert response.status_code == 201, response.text
    first = response.json()
    assert first["text"] == "Sing to me of the man, Muse"
    assert (first["page"], first["speaker"], first["book_id"]) == (3, None, book["id"])

    second = client.post(url, json={"text": "Nobody", "page": 1, "speaker": " Odysseus "}).json()
    assert second["speaker"] == "Odysseus"
    # By page.
    assert [q["id"] for q in client.get(url).json()] == [second["id"], first["id"]]

    response = client.patch(f"/api/quotes/{second['id']}", json={"page": 9, "speaker": ""})
    assert response.status_code == 200
    assert (response.json()["page"], response.json()["speaker"]) == (9, None)

    assert client.delete(f"/api/quotes/{first['id']}").status_code == 204
    assert [q["id"] for q in client.get(url).json()] == [second["id"]]
    assert client.delete(f"/api/quotes/{first['id']}").status_code == 404


def test_quote_validation(client, add_book):
    book = add_book()
    url = f"/api/books/{book['id']}/quotes"
    assert client.post(url, json={"text": "   ", "page": 1}).status_code == 422
    assert client.post(url, json={"text": "Hi"}).status_code == 422  # the page is required
    assert client.post(url, json={"text": "Hi", "page": 0}).status_code == 422
    assert client.post("/api/books/999/quotes", json={"text": "Hi", "page": 1}).status_code == 404
    quote = client.post(url, json={"text": "Hi", "page": 1}).json()
    assert client.patch(f"/api/quotes/{quote['id']}", json={"text": None}).status_code == 422


def test_quotes_go_with_the_book(client, add_book):
    book = add_book()
    client.post(f"/api/books/{book['id']}/quotes", json={"text": "Hi", "page": 1})
    assert client.delete(f"/api/books/{book['id']}").status_code == 204


def test_quotes_round_trip_through_a_backup(add_book, client, session, sessions):
    book = add_book("Metamorphoses")
    client.post(
        f"/api/books/{book['id']}/quotes",
        json={"text": "In nova fert animus", "page": 1, "speaker": "Ovid"},
    )
    payload = userdata.export_data(session)
    assert payload["books"][0]["quotes"] == [
        {"text": "In nova fert animus", "page": 1, "speaker": "Ovid"}
    ]

    # Importing again adds nothing; a new quote is merged in.
    payload["books"][0]["quotes"].append({"text": "Omnia mutantur", "page": 15, "speaker": None})
    summary = userdata.import_data(session, payload, default_owner="Me")
    assert (summary.updated, summary.errors) == (1, [])
    session.commit()
    quotes = client.get(f"/api/books/{book['id']}/quotes").json()
    assert [(q["text"], q["page"]) for q in quotes] == [
        ("In nova fert animus", 1),
        ("Omnia mutantur", 15),
    ]
